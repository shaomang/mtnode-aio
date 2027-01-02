// MTNode Director Console tool (runs INSIDE the dsh runtime process).
//
// Registers mtnode_director so an agent can operate the ENTIRE Director Console
// (Work → Global Docs/Assets → Chapter → Global Activation → Shots → Structured
// Prompt Validation → Refs → Video/Image/Audio Generation → Take QA → NLE
// Timeline Edit → FFmpeg Render / NLE Export) end-to-end with zero manual steps.
//
// Protocol (newline-delimited JSON), same bridge as manifest-plugin.mjs:
//   plugin → gateway: {t:'director', id, sessionId, action, params}
//   plugin → gateway: {t:'drop', id, sessionId}
//   gateway → plugin: {t:'director-result', id, ok, result?, error?} | {t:'abort', id}

import { createConnection } from 'node:net'
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { isToolHidden } from './tool-visibility.mjs'

export const name = 'mtnode-director'
export const inject = ['tools']

const ACTIONS = [
  'list_works', 'get_work', 'get_work_brief', 'create_work', 'update_work', 'delete_work', 'open_work_folder',
  'inspect_work_folder', 'import_work_folder', 'export_work_zip', 'import_work_zip',
  'work_dashboard_update', 'sync_work_files',
  'prefs_get', 'prefs_update',
  'global_doc_upsert', 'global_doc_delete',
  'asset_list', 'asset_get', 'sync_voice_ref_assets',
  'global_asset_upsert', 'global_asset_delete',
  'asset_library_list', 'sync_to_asset_library', 'import_from_asset_library',
  'chapter_create', 'chapter_update', 'chapter_delete',
  'chapter_doc_upsert', 'chapter_doc_delete',
  'chapter_asset_upsert', 'chapter_asset_delete',
  'chapter_activate_global', 'chapter_effective_context',
  'shot_upsert', 'shot_batch_upsert', 'shot_batch_update_video_config', 'shot_delete',
  'shot_set_refs', 'shot_validate_prompt', 'shot_add_take', 'shot_update_take', 'shot_select_take', 'shot_review', 'postprocess_take', 'batch_postprocess_videos',
  'sculta_spec', 'previz_build', 'previz_update', 'previz_render', 'previz_sketch_upsert', 'previz_sketch_generate', 'previz_sketch_batch_generate',
  'spec_update', 'prompt_target_upsert', 'prompt_target_delete', 'generate_target_prompt',
  'timeline_get', 'timeline_notes_get', 'timeline_lyrics_get', 'timeline_lyrics_set', 'timeline_sync_shots', 'timeline_edit', 'postprocess_clip', 'detach_clip_audio',
  'audio_structure_get', 'audio_structure_set', 'audio_split_to_shots',
  'extract_last_frame', 'render_final', 'timeline_render_to_asset', 'export_nle', 'export_raw_media', 'export_davinci_bundle',
  'list_engines', 'audio_studio_get', 'voice_list', 'voice_bind', 'voice_clone', 'voice_design', 'voice_design_batch', 'voice_batch_breeze', 'voice_emotion_derive', 'voice_generate_asset', 'voice_test_line', 'music_suno_action',
  'generate_asset_image', 'refine_asset_image', 'generate_asset_audio', 'generate_shot_image',
  'generate_shot_video', 'video_fix_get', 'video_fix_set', 'video_fix_generate', 'list_video_tasks', 'generate_shot_tts', 'generate_bgm',
  'qa_take', 'canvas_sync', 'refresh_ui',
]

const DIRECTOR_DESC = `MTNode Director Console tool (Work → Docs/Assets → Chapter → Shots/Previz/Prompts → Gen → NLE → Export).
Tip: Start with get_work_brief (or <workDir>/WORK.md); use asset_list/asset_get instead of scanning global/assets.json.

Hierarchy:
- Work (create_work / update_work / inspect_work_folder / import_work_folder / export_work_zip / import_work_zip / work_dashboard_update / sync_work_files / open_work_folder / delete_work): 12-col Dashboard, look.defaultVideoBrand, global.docs & global.assets.
  - import_work_folder copies source→target. export_work_zip/import_work_zip pack/restore .zip. delete_work (deleteFiles:true trashes files). open_work_folder opens <workDir>.
- Cross-Work Vocab (prefs_get / prefs_update): shared cameraAngles, focalLengths, lightingPresets in prefs.json (arrays/patches/reset:true).
- Chapter (chapter_create): **1 Chapter = 1 complete standalone deliverable video** (own NLE & MP4). **NEVER split acts/scenes inside one video into chapters** — label via shot.sceneTag. Owns docs/assets & activated ids (chapter_activate_global; chapter_effective_context defaults slim, options.detail:"full" for raw).
- Segments (片段) & Sub-Shots (分镜):
  - Each segment (shot_upsert / shot_batch_upsert) has 3 layers: (1) plot **storyDesc**, (2) **subShots** ([{id,order,title,durationSec,shotSize,cameraMove,cameraAngle,focalLength,lighting,description,dialogue,previz}]) + shared previzStage, and (3) multi-brand **promptTargets**.
  - Prompts by **brand** via prompt_target_upsert/delete / generate_target_prompt: video (kling,wan,minimax,jimeng,vidu,veo,sora,runway,luma,generic,custom), image (midjourney,openai,google,flux,qwen,jimeng_img,sd,custom). Same-family shares; incompatible regenerates. Author real prompts (no boilerplate).
- 3D Clay Previz (Sculta WASM + Three.js): sculta_spec (topic?:deform|curves|uv|remesh|scene), previz_build (Sculta→GLB+PNG), previz_update (cameraTrack,actorTracks,shadeMode,lightingPreset,addRender), previz_render (mode:image|video,style:clay|shaded|depth|wire,timeSec). Sketch: previz_sketch_upsert, previz_sketch_generate, previz_sketch_batch_generate.
- Assets (asset_list/asset_get/global_asset_upsert/chapter_asset_upsert): image(char/scene/prop/style), video_frame(tail,no auto-link), audio(voice|bgm|sfx), video(ref|motion|vfx|gen).
  - Voice reference auto-sync (\`sync_voice_ref_assets\`, idempotent): scans global/chapter character assets' \`audioBrief.stdAudioPath\` (audioProfile.refAudioPath, existing WAV); registers missing \`@<Character>_标准音色参考\` audio assets, activates them in chapters, and preserves existing OP/voice assets without overwriting.
  - External MCP rhythm (\`audio_structure_get\`/\`set\`/\`audio_split_to_shots\`): float \`bpm\`, \`beatOffsetSec\`, \`timeSignature\`, \`beatGrid\`, \`sections\`, \`markers\`, \`instrumentCues\`.
  - \`generate_asset_audio\`: voice/bgm gen. **Base Spec (\`data.spec\`)**: key-value; \`replaceSpec:true\` overwrites. **AI Image (\`generate_asset_image\`)**: \`imageEngineId/providerId/model/count(1-6)/size/imgQuality/useRefs/asCandidates/targetRefId\`. **Refine (\`refine_asset_image\`)**: I2I-only refine (manual confirm required), appends alt ref; \`imagePath,assetId?,scope?,chapterId?,imageEngineId/model,prompt,size?,count(1-4),consistentEdit?\`.
  - refGallery: \`addRefs/removeRefPaths/removeRefIds\`, placeholders, \`@Handle/<subKey>\`, \`shot_set_refs\`. Local media copies into \`media/\`.
- MTNode Asset Library Sync: \`sync_to_asset_library\` (idempotent; dryRun?,pruneMissing?), \`asset_library_list\`, \`import_from_asset_library\`.
- Takes & Post-Processing (shot_add_take / shot_update_take / shot_select_take / postprocess_take / batch_postprocess_videos): stages (raw|upscaled|interpolated|upscaled_interp|fix|alt|final), auto suffixes, import ext video (path/paths,imported:true,syncShotDuration?), local/cloud upscale/interp. Syncs v1 (addToTimeline:false skips).
- Video Repair (video_fix_get / video_fix_set / video_fix_generate): work.videoFixConfigs[key] by shotId+takeId|assetId|videoPath|clipId. Pins source as @视频1; outputs fix candidate.
- Shot Review (shot_review): 0–5 (0=通过,3–5=建议重做); batch via data.reviews.
- Audio Studio: audio_studio_get / voice_list / voice_bind / voice_clone / voice_design / voice_design_batch(count:1-5) / voice_batch_breeze / voice_emotion_derive / voice_generate_asset / voice_test_line / music_suno_action / generate_asset_audio / generate_bgm. Paid confirms.
- UI Sync (refresh_ui): reload & render; workId, chapterId, shotId, data.tab, data.chapterSubTab, data.audioStudioTab, data.globalMode (dashboard|docs|characters|props|scenes|video_frames|audio|video|settings), data.switchView, data.refreshBackends.

Pipeline:
1. list_engines → inspect available video/image/TTS/BGM backends & models.
2. create_work → global_doc_upsert (master_plan + iron_rules) → global_asset_upsert (importSrcPath or generate_asset_image).
3. chapter_create (activateAllGlobal:true) → shot_batch_upsert (segments with subShots) → shot_validate_prompt → shot_set_refs.
4. (Optional) sculta_spec → previz_build → previz_update (camera keyframes) → previz_render (clay/depth PNG or camera video).
5. generate_shot_image / generate_shot_video / generate_shot_tts / generate_bgm → qa_take / extract_last_frame → shot_select_take.
   - Aligned Audio Reference: shot_upsert/generate_shot_video accept videoNode.useAlignedAudioRef (bool) & alignedAudioTrackIds (string[]).
   - Prev-Tail First Frame: last frames archive as \`video_frame\` assets (never auto-linked); opt in per shot via \`usePrevTail:true\` (\`continuity.mode:"prev_tail"\`) or \`@上一镜尾帧\`/\`@prev_tail\` (batch gen warns to run serially or clear).
   - Batch Video Config: shot_batch_update_video_config applies sparse data.patch (engineType/providerId/model/mediaMode/resolution/ratio/duration/useAlignedAudioRef/h3Mode/steps/fps/seed/taskType/shotType/outputFormat/returnLastFrame/watermark/enhancePrompt/klingToolMode/klingHdr/klingKeepOriginalSound/extraParams) + negativePromptMode (keep|replace|append).
   - Video Task Resume: generate_shot_video persists lastVideoTaskId; list_video_tasks fetches resumable cloud tasks; resume via data.resumeTaskId without re-billing.
6. timeline_sync_shots (upsert) → timeline_edit (t1+V1/A1; ops: add_clip|update_clip|batch_update_clips|move_clip|move_clips|trim_clip|split_clip|delete_clip|ripple_delete|delete_clips|ripple_delete_clips|delete_gap|add_track|delete_track|update_track|batch_update_tracks|reorder_tracks|set_mix|set_previz_track; track: height/showLyrics/showInstruments; audio: isVocal/lyricsCues/instrumentCues/overlayOffsetSec/decoupleAudioOverlays; speed 0.1..16; fadeInSec/fadeOutSec; text: posX/posY/showInPreview; 插入/波纹移动: add_clip 支持 rippleIntoGap:true + insertPush:true 短空隙从间隙起点放入并右移后段; move_clip/move_clips 支持 rippleIntoGap:true + insertPush:true，可配 insertAtSec/leadClipId/syncLock/decoupleAudioOverlays，源位置按波纹删闭合（源块之后片段左移被移跨度），落点按同跨度右移后段，使源与目标之后的片段时间戳不变、不新增时间空白).
   - **Lyrics v1.1**: NEVER estimate from \`audioProfile.lyrics\`; explicit \`startSec/endSec\` (+ optional \`words\`) via \`timeline_lyrics_get\`/\`timeline_lyrics_set\`.
   - Call timeline_notes_get (or timeline_get.notes / CHAPTER.md) for annotations, overlappingShots, and expanded \`@词\`/\`@乐\` \`audioRefs\` before editing plot/shots/prompts!
   - postprocess_clip: upscale(data.opKind:"upscale", scale:2|4, targetLongSide, upscaleModel) or interp("interp", multiplier:2|3|4) on NLE video clips (clipId|clipIds|allVideoClips; useCloud, lowVram). Preserves originalPath, replaces in-place, tracks cumulative upscaleFactor/fps.
   - detach_clip_audio: extracts audio from video clip(s) into WAV, adds aligned clip, mutes source. update_track: muted mutes audio only; visible:false hides picture.
7. render_final (MP4+SRT; startSec/endSec), timeline_render_to_asset (cut→edited_cut; scope,name?,handle?,videoRole?,existingPath?), export_nle (jianying/fcpxml/otio/edl/srt; installToJianying?,draftName?,includePrevizSketches?,includeLyrics?), export_raw_media (copy selected video/audio to dir; exportDir,items?,splitByKind?,prefixOrder?), export_davinci_bundle (FCPXML/OTIO/SRT+import_to_resolve.py; projectName?,exportDir?,includeAllTakes?,copyStems?).`

export function apply(ctx) {
  if (isToolHidden('mtnode_director')) return
  const port = Number(process.env.MTNODE_BRIDGE_PORT || 0)
  let socket = null
  let buf = ''
  const pending = new Map()

  const send = (obj) => {
    if (socket && !socket.destroyed) {
      try { socket.write(JSON.stringify(obj) + '\n') } catch {}
    }
  }

  const failAll = (err) => {
    for (const [id, p] of pending) {
      pending.delete(id)
      p.reject(err)
    }
  }

  const onLine = (line) => {
    let m
    try { m = JSON.parse(line) } catch { return }
    if (!m || typeof m.id !== 'string') return
    const p = pending.get(m.id)
    if (!p) return
    if (m.t === 'director-result') {
      pending.delete(m.id)
      if (m.ok === false) p.reject(new Error(String(m.error || 'director op failed')))
      else p.resolve(m.result == null ? { ok: true } : m.result)
    } else if (m.t === 'abort') {
      pending.delete(m.id)
      p.reject(new Error('director op aborted'))
    }
  }

  const connect = () => {
    if (!Number.isInteger(port) || port <= 0) return
    const s = createConnection({ host: '127.0.0.1', port })
    socket = s
    s.on('data', (d) => {
      buf += d.toString()
      let i
      while ((i = buf.indexOf('\n')) >= 0) {
        const line = buf.slice(0, i).trim()
        buf = buf.slice(i + 1)
        if (line) onLine(line)
      }
    })
    s.on('error', () => {})
    s.on('close', () => {
      if (socket === s) socket = null
      failAll(new Error('director channel closed'))
      setTimeout(connect, 2000)
    })
  }
  connect()

  const rpc = (action, params, exec, timeoutMs) => {
    if (!socket || socket.destroyed) {
      return Promise.reject(new Error('director channel unavailable (only works inside MTNode)'))
    }
    const id = randomUUID()
    const sessionId = exec && exec.agent ? String(exec.agent.id || '') : ''
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      send({ t: 'director', id, sessionId, action, params: params || {} })
      const timer = setTimeout(() => {
        if (!pending.has(id)) return
        pending.delete(id)
        reject(new Error('director op timed out'))
      }, Number(timeoutMs) > 0 ? Number(timeoutMs) : 600000)
      if (timer.unref) timer.unref()
      const onAbort = () => {
        if (!pending.has(id)) return
        pending.delete(id)
        send({ t: 'drop', id, sessionId })
        reject(new Error('director op aborted'))
      }
      exec && exec.signal && exec.signal.addEventListener('abort', onAbort, { once: true })
    })
  }

  ctx.tools.register(defineTool({
    name: 'mtnode_director',
    description: DIRECTOR_DESC,
    parameters: {
      action: { type: 'string', required: true, enum: ACTIONS, description: 'Director op.' },
      workId: { type: 'string', description: 'Work ID.' },
      chapterId: { type: 'string', description: 'Chapter (= 1 complete deliverable video / episode) ID.' },
      shotId: { type: 'string', description: 'Shot ID.' },
      docId: { type: 'string', description: 'Doc ID.' },
      assetId: { type: 'string', description: 'Asset ID.' },
      takeId: { type: 'string', description: 'Take ID.' },
      detail: { type: 'string', enum: ['summary', 'standard', 'full'], description: 'Detail.' },
      data: { type: 'object', additionalProperties: true, description: 'Payload.' },
      ops: { type: 'array', items: { type: 'object', additionalProperties: true }, description: 'Batch ops.' },
      options: { type: 'object', additionalProperties: true, description: 'Options.' },
    },
    timeoutMs: 600000,
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const action = String((args && args.action) || 'list_works')
      return rpc(action, args || {}, exec, 600000)
    },
  }))
}
