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
  'inspect_work_folder', 'import_work_folder',
  'work_dashboard_update', 'sync_work_files',
  'prefs_get', 'prefs_update',
  'global_doc_upsert', 'global_doc_delete',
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
  'extract_last_frame', 'render_final', 'export_nle', 'export_davinci_bundle',
  'list_engines', 'audio_studio_get', 'voice_list', 'voice_bind', 'voice_clone', 'voice_design', 'music_suno_action',
  'generate_asset_image', 'generate_asset_audio', 'generate_shot_image',
  'generate_shot_video', 'list_video_tasks', 'generate_shot_tts', 'generate_bgm',
  'qa_take', 'canvas_sync', 'refresh_ui',
]

const DIRECTOR_DESC = `Full-lifecycle MTNode Director Console tool (Work → Dashboard/Global Docs/Assets → Chapter → Activation → Segments & Sub-Shots → 3D Clay Previz → Brand Prompts → Video/Image/Audio Gen → NLE Timeline → MP4/NLE Export).
Tip: Start with get_work_brief (or resource mtnode://director/work/{workId}/brief / <workDir>/WORK.md) to read global info ordered by the Dashboard grid layout with minimal tokens.

Hierarchy:
- Work (create_work / update_work / inspect_work_folder / import_work_folder / work_dashboard_update / sync_work_files / open_work_folder / delete_work): top-level project with a 12-column snap-grid Dashboard (local cover, show/hide modules, resizable {x,y,w,h} cards), default target video model brand (look.defaultVideoBrand / data.defaultVideoBrand), global.docs (free custom CRUD) & global.assets.
  - import_work_folder requires separate sourceDir and targetDir (rejects same/nested paths to avoid polluting source), copies all files into targetDir without referencing source, and imports directly if source is MTNode Director format.
  - delete_work defaults to removing the index entry only; pass options.deleteFiles:true to also move project files (and workspace mirror) to OS Recycle Bin.
  - open_work_folder opens OS file explorer directly at <workDir>.
- Cross-Work Global Vocabulary (prefs_get / prefs_update): manages customizable cameraAngles, focalLengths, and lightingPresets shared across all works (persisted in <DATA_DIR>/director/prefs.json; supports full arrays, add/remove patches, or reset:true).
- Chapter (chapter_create): **1 Chapter = 1 complete standalone deliverable video** (e.g., 1 full episode of a short drama, or the single complete film for a standalone short/TVC/MV; each Chapter owns its own independent 6-track NLE timeline and final MP4 export). **NEVER split narrative acts/scenes inside a single video (e.g. 第一幕/第二幕, Act 1/2/3, Opening/Climax) into multiple chapters** — keep all segments of one complete video in ONE chapter's shots and label internal acts/scenes via shot.sceneTag. Has own docs/assets and activatedGlobalDocIds/activatedGlobalAssetIds (chapter_activate_global).
- Segments (片段) & Sub-Shots (分镜):
  - Each segment (shot_upsert / shot_batch_upsert) is strictly structured in 3 layers: (1) model-agnostic general plot **storyDesc** (aliases: plot / generalPlot), (2) ordered **subShots** array ([{id, order, title, durationSec, shotSize, cameraMove, cameraAngle, focalLength, lighting, description, dialogue, previz}]) plus an optional shared previzStage, and (3) multi-brand **promptTargets** bound to concrete model brands.
  - Prompts are organized by **brand** (not version) via prompt_target_upsert / prompt_target_delete / generate_target_prompt: video brands (kling, wan, minimax, jimeng, vidu, veo, sora, runway, luma, generic, custom) and image brands (midjourney, openai, google, flux, qwen, jimeng_img, sd, custom). A work can set a default target brand on the Dashboard (look.defaultVideoBrand), while a single segment plot can bind MULTIPLE brands simultaneously. Same-family brands share prompts (e.g. jimeng↔vidu, veo↔sora↔runway↔luma, openai↔google, qwen↔jimeng_img); incompatible families must regenerate. Agents author real prompt text directly (no script-generated boilerplate drafts).
- 3D Clay Previz (Sculta WASM + Three.js, Segment-Level):
  - sculta_spec: retrieve the Sculta-Pipe declarative 3D modeling spec (optional data.topic: deform|curves|uv|remesh|scene).
  - previz_build: compile Sculta-Pipe code into one unified Y-up GLB (+ studio preview PNG) for the entire segment (shot.previzStage, covering all subShots). Automatically initializes a default camera framing track across 0..totalDurationSec if empty.
  - previz_update: edit segment cameraTrack keyframes ([{t, pos:[x,y,z], target:[x,y,z], focalMm, rollDeg, ease}] — use ease:"step" for hard cuts at sub-shot boundaries), actorTracks ({[partName]: [{t, visible, offset:[dx,dy,dz], pos:[x,y,z], rotDeg:[rx,ry,rz], scale, ease:"step"|"smooth"|"linear"}]}), shadeMode (clay|shaded|depth|wire), lightingPreset, lightAzimuth, lightElevation, lightIntensity, showGrid, or record renders (data.addRender, setAsFirstFrame, attachAsRef).
  - previz_render: render the segment's 3D previz headlessly via Three.js to PNG (data.mode:"image", data.style:clay|shaded|depth|wire, data.timeSec) or full-segment MP4/WebM animatic video (data.mode:"video"), persist under media/previz/, and optionally attach as reference / first frame.
  - Sketch Storyboard Previz (per subShot): previz_sketch_upsert writes sketch images (importSrcPath/base64/path, style: storyboard_bw|manga_ink|marker_rough|watercolor_board, optional data.items batch), previz_sketch_generate calls image engine for one subShot, previz_sketch_batch_generate batch-generates across shot/chapter (skipExisting, useRefs).
- Multi-ref Asset Gallery, 3 Media Libraries & Placeholder Assets (global_asset_upsert / chapter_asset_upsert / generate_asset_audio):
  - Assets are organized into 3 media libraries: **image** (character/scene/prop/style/image), **audio** (audioProfile.role: voice|bgm|sfx), and **video** (videoRole: ref_clip|motion_ref|vfx_plate|generated).
  - Audio assets carry audioProfile (role, provider, durationSec, loopable, useCloud; voice fields; bgm: styleTags/negativeTags/lyrics/title/bpm[float 0.01]/beatOffsetSec/timeSignature/beatGrid/sections/markers/instrumental/vocalGender/format; sfx: sfxCategory), audio prompt targets, and refGallery (master/voice_sample/take/dry/mix/stem/ref).
  - External MCP rhythm/structure (\`audio_structure_get\`/\`audio_structure_set\`/\`audio_split_to_shots\`): analysis & stems stay external. Write float \`bpm\`, \`beatOffsetSec\`, \`timeSignature\`, \`beatGrid\`, \`sections\`, \`markers\`(hit|drop|fill|silence|cut|flashcard), \`instrumentCues\`([{id,startSec,endSec,instrument,label,detail?,color?}]). Use \`audio_split_to_shots\` to build shot cards from intervals.
  - \`generate_asset_audio\`: generate audio directly into a voice/bgm asset (Breeze/DeepSeek/MOSS-TTS/Suno/YuE2).
  - **Base Spec (\`data.spec\`)**: author content-driven key-values (\`[{key,label,value}]\` or plain object); empty standard placeholders are pruned automatically. Pass \`data.replaceSpec:true\` (or \`specMode:"replace"\`) to overwrite old spec rows cleanly instead of merging.
  - **AI Image Gen (\`generate_asset_image\`)**: supports cloud/MCP & local engines; accepts \`imageEngineId/providerId/model/count(1-6)/size/imgQuality/imgBackground/useRefs/asCandidates/targetRefId\`.
  - refGallery supports incremental \`addRefs/removeRefPaths/removeRefIds\`, placeholder slots (\`placeholder:true,path:""\`), unique \`@Handle/<subKey>\` tokens, and \`shot_set_refs\` multi-image bindings. All imported local media is copied into \`media/\`.
- Cross-Work MTNode Asset Library Sync (asset_library_list / sync_to_asset_library / import_from_asset_library):
  - sync_to_asset_library: idempotently syncs work assets (global + chapter, optional data.includeGenerated:true) into MTNode's shared Asset Library under 导演台作品/<workName>/<全局素材|第XX章 ...>/<类型>/.
  - asset_library_list: browse/search MTNode's shared Asset Library (data.filter, data.category, data.type).
  - import_from_asset_library: copy library asset(s) (data.libraryAssetId / libraryAssetIds / libraryRel) into a work's global or chapter asset list (true self-contained file copy; optional data.activateInAllChapters).
- Segment Takes & Post-Processing (shot_add_take / shot_update_take / shot_select_take / postprocess_take / batch_postprocess_videos): tracks pipeline stage (raw|upscaled|interpolated|upscaled_interp|alt|final), auto suffixes (1#, 2#, 2x, 2x_2#, 2x_interp), parentTakeId, and runs real video_upscale/video_interp locally or via cloud compute (data.useCloud:true). Newly generated, resumed, post-processed, or adopted video takes (kind:"video") automatically insert into or update the chapter timeline (v1) in-place (returns timelineAction/timelineClip; pass data.addToTimeline:false or data.syncTimeline:false to opt out).
  - batch_postprocess_videos: runs separate batch upscale (data.opKind:"upscale", scale:2|4, targetLongSide, upscaleModel) or batch frame interpolation (data.opKind:"interp", multiplier:2|3|4) on Video Asset Library entries (data.entryKeys, data.assetIds, data.shotIds, or all videos). Tracks cumulative upscaleCount & interpCount (skips already-processed entries by default unless force:true / skipAlreadyProcessed:false), returns an order warning if interpolating un-upscaled videos (upscaling high-FPS video later is much slower), preserves originals, and replaces matching clips in chapter timelines (replaceInTimeline !== false).
- Shot Review & Redo Recommendation (shot_review): rate any shot 0–5 (0=通过/approved, 1=微瑕可用, 2=可选重做, 3=建议重做, 4=高度建议, 5=强烈建议) with comment/reason/takeId/clear. Supports single (shotId + data) or batch (data.reviews:[{shotId|code, redoLevel, shouldRedo?, comment?, reason?}]). Shots at redoLevel >= 3 are automatically checked in Batch Video Generation. Modifying a shot's video prompt (shot_upsert / shot_batch_upsert / prompt_target_upsert) when a video Take already exists automatically raises review.redoLevel >= 3 (promptChanged:true, shouldRedo:true). Generating & selecting a new video Take archives the old review and resets the shot to unreviewed (待审).
- Audio Studio (audio_studio_get / voice_list / voice_bind / voice_clone / voice_design / music_suno_action / generate_asset_audio / generate_bgm):
  - Unified Voice Studio (Breeze TTS 2, MOSS-TTS-Nano, DeepSeek TTS, cloud TTS, shared Bailian/MiniMax/Ark Seed Audio 1.5) & Music Studio (Suno MCP with quota/library/adopt/extend/weirdness/styleWeight/previewFirst, ACE-Flash, ACE-Step 1.5, YuE2).
  - voice_bind binds voice fields onto a character/audio asset; voice_clone & voice_design invoke Bailian CLI; music_suno_action runs data.op: quota|library|adopt|extend.
  - Note: Cost-incurring cloud/credit MCP actions (paid video/image/TTS/Suno/adopt/extend/cloud-compute/voice_clone/voice_design/LLM) require confirmation via a persistent dialog inside MTNode; rejecting returns rejectedByUser:true.
- UI Sync (refresh_ui): reload Director work list & active work from disk and re-render the UI; supports workId, chapterId, shotId, data.tab (global|chapter|nle|info), data.chapterSubTab (storyboard|audio|nle), data.audioStudioTab (voice|music), data.globalMode (dashboard|docs|characters|props|scenes|audio|video|settings), data.switchView:true, data.refreshBackends:true.

Autonomous zero-human pipeline:
1. list_engines → inspect available video/image/TTS/BGM backends & models.
2. create_work → global_doc_upsert (master_plan + iron_rules) → global_asset_upsert (importSrcPath or generate_asset_image).
3. chapter_create (activateAllGlobal:true) → shot_batch_upsert (segments with subShots) → shot_validate_prompt → shot_set_refs.
4. (Optional) sculta_spec → previz_build → previz_update (camera keyframes) → previz_render (clay/depth PNG or camera video).
5. generate_shot_image / generate_shot_video / generate_shot_tts / generate_bgm → qa_take / extract_last_frame → shot_select_take.
   - Aligned Audio Reference: shot_upsert and generate_shot_video accept videoNode.useAlignedAudioRef (bool, trim/mix NLE audio clips overlapping this shot as the primary audio reference) and videoNode.alignedAudioTrackIds (string[], optional track filter; empty = mix all unmuted overlapping audio tracks).
   - Batch Video Config: shot_batch_update_video_config applies a sparse data.patch (engineType/providerId/model/mediaMode/resolution/ratio/duration/useAlignedAudioRef/h3Mode/steps/fps/seed/taskType/shotType/outputFormat/returnLastFrame/watermark/enhancePrompt/klingToolMode/klingHdr/klingKeepOriginalSound/extraParams) plus optional negativePromptMode (keep|replace|append) & negativePrompt across data.shotIds (or entire chapter when omitted).
   - Video Task Resume: generate_shot_video persists taskId to shot.videoNode.lastVideoTaskId immediately upon submission. Call list_video_tasks (workId/shotId or data.providerId) to fetch recent resumable cloud tasks (HappyWan/Bailian/Kling/LibTV/RunningHub/Vidu/Jimeng/TapNow/Updream), then call generate_shot_video with data.resumeTaskId to continue polling & download without re-submitting or double-billing.
6. timeline_sync_shots (upsert) → timeline_edit (top t1+V1/A1; ops: add_clip|update_clip|batch_update_clips|move_clip|move_clips|trim_clip|split_clip|delete_clip|ripple_delete|delete_clips|ripple_delete_clips|delete_gap|add_track|delete_track|update_track|batch_update_tracks|reorder_tracks|set_mix; update_track: height/showLyrics/showInstruments; audio: isVocal/lyricsCues/instrumentCues/overlayOffsetSec/decoupleAudioOverlays; speed 0.1..16; fadeInSec/fadeOutSec; text: posX/posY/showInPreview).
   - **Lyrics v1.1**: NEVER estimate from \`audioProfile.lyrics\`; explicit \`startSec/endSec\` (+ optional \`words\`) via \`timeline_lyrics_get\`/\`timeline_lyrics_set\`.
   - Call timeline_notes_get (or timeline_get.notes / CHAPTER.md) for annotations, overlappingShots, and expanded \`@词\`/\`@乐\` \`audioRefs\` before editing plot/shots/prompts!
   - postprocess_clip: upscale(data.opKind:"upscale", scale:2|4, targetLongSide, upscaleModel) or interp("interp", multiplier:2|3|4) on NLE video clips (clipId|clipIds|allVideoClips; useCloud, lowVram). Preserves originalPath, replaces in-place, tracks cumulative upscaleFactor/fps.
   - detach_clip_audio: extracts audio from video clip(s) into WAV, adds aligned clip, mutes source. update_track: muted mutes audio only; visible:false hides picture.
7. render_final (MP4+SRT via FFmpeg), export_nle (jianying/fcpxml/otio/edl/srt), and/or export_davinci_bundle (writes multi-track timeline.fcpxml, timeline.otio, subtitles.srt, manifest.json, and DaVinci Resolve Python API auto-import script import_to_resolve.py into <workDir>/davinci/<projectName>/; options/data: projectName?, exportDir?, includeAllTakes?:true, copyStems?:false).`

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
