// MTNode Research Workbench tool (runs INSIDE the dsh runtime process).
//
// Registers mtnode_research so internal & external Agents (Claude Code, Codex,
// Cursor, Antigravity, OpenCode, etc.) can read/write notes (logged to
// changes.jsonl), literature, citations, synthesis matrices, SM-2 flashcards,
// evidence audits, slide scripts, AND submit custom Remotion TSX file trees
// directly to MTNode's local Remotion renderer (`research:slidesVideo`).
//
// Available to ALL users (no admin gate).
//
// Protocol (newline-delimited JSON), same bridge as manifest/director plugins:
//   plugin -> gateway: {t:'research', id, sessionId, action, params}
//   plugin -> gateway: {t:'drop', id, sessionId}
//   gateway -> plugin: {t:'research-result', id, ok, result?, error?} | {t:'abort', id}

import { createConnection } from 'node:net'
import { randomUUID } from 'node:crypto'
import { defineTool } from '@deepseek-ai/dsh-tools'
import { isToolHidden } from './tool-visibility.mjs'

export const name = 'mtnode-research'
export const inject = ['tools']

const ACTIONS = [
  'status', 'init_workspace', 'queue_get', 'queue_update', 'refresh_ui',
  'list_notes', 'read_note', 'write_note', 'delete_note', 'search_vault', 'backlinks',
  'list_library', 'add_literature', 'import_bibliography', 'update_literature',
  'format_citations', 'export_bibliography', 'lookup_doi', 'search_academic',
  'get_graph', 'audit_evidence',
  'get_matrix', 'upsert_matrix',
  'get_flashcards', 'upsert_flashcards',
  'parse_document', 'export_document',
  'list_slides', 'get_slide_deck', 'save_slide_script', 'export_slides',
  'remotion_status', 'render_remotion_video',
]

const RESEARCH_DESC = `Open MTNode Research Workbench tool for students, teachers, and academic researchers.
Available to ALL users. Supports MCP-first delegation: external Agents perform deep reading, synthesis, verification, and custom Remotion TSX authoring while MTNode provides deterministic local storage, citations, audits, exports, and local Remotion MP4 rendering.

Key action groups:
- Workspace: status | init_workspace | queue_get | queue_update | refresh_ui
- Notes & Search (logged to changes.jsonl): list_notes | read_note | write_note | delete_note | search_vault (supports kind:/verify:/tag:/author:/year:/cite:/has:formula) | backlinks
- Literature & Citations: list_library | add_literature | import_bibliography (BibTeX/RIS/EndNote/CNKI/CSL-JSON auto-detect + dedup) | update_literature | format_citations (gbt7714/gbt7714-ay/apa/ieee/mla/chicago) | export_bibliography (bibtex/ris/csl-json) | lookup_doi | search_academic (source: openalex/crossref/arxiv/pubmed/s2)
- Graph & Audit: get_graph | audit_evidence (contradictions, ungrounded claims, missing citations, local in-degree/co-citations, dangling links, orphans)
- Synthesis Matrix & SM-2 Flashcards: get_matrix | upsert_matrix | get_flashcards | upsert_flashcards
- Documents & Export: parse_document (.pdf/.docx/.pptx/.xlsx/.tex) | export_document (format: pdf/latex/word/markdown/bibtex/ris; template: ctex-gbt7714/ieee/generic)
- Slides & Open Remotion Renderer: list_slides | get_slide_deck | save_slide_script | export_slides | remotion_status | render_remotion_video
  - For custom videos, pass files: { "Composition.tsx": "...", ... } (exports Main & inputs; allowed imports: react, react-dom, remotion, three, @remotion/three, @react-three/fiber, relative paths) plus width, height, fps, durationSeconds/durationInFrames, props, narrationPath, outputPath. MTNode renders locally via Remotion.`

export function apply(ctx) {
  if (isToolHidden('mtnode_research')) return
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
    if (m.t === 'research-result') {
      pending.delete(m.id)
      if (m.ok === false) p.reject(new Error(String(m.error || 'research op failed')))
      else p.resolve(m.result == null ? { ok: true } : m.result)
    } else if (m.t === 'abort') {
      pending.delete(m.id)
      p.reject(new Error('research op aborted'))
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
      failAll(new Error('research channel closed'))
      setTimeout(connect, 2000)
    })
  }
  connect()

  const rpc = (action, params, exec, timeoutMs) => {
    if (!socket || socket.destroyed) {
      return Promise.reject(new Error('research channel unavailable (only works inside MTNode)'))
    }
    const id = randomUUID()
    const sessionId = exec && exec.agent ? String(exec.agent.id || '') : ''
    return new Promise((resolve, reject) => {
      pending.set(id, { resolve, reject })
      send({ t: 'research', id, sessionId, action, params: params || {} })
      const timer = setTimeout(() => {
        if (!pending.has(id)) return
        pending.delete(id)
        reject(new Error('research op timed out'))
      }, Number(timeoutMs) > 0 ? Number(timeoutMs) : 600000)
      if (timer.unref) timer.unref()
      const onAbort = () => {
        if (!pending.has(id)) return
        pending.delete(id)
        send({ t: 'drop', id, sessionId })
        reject(new Error('research op aborted'))
      }
      exec && exec.signal && exec.signal.addEventListener('abort', onAbort, { once: true })
    })
  }

  ctx.tools.register(defineTool({
    name: 'mtnode_research',
    description: RESEARCH_DESC,
    parameters: {
      action: { type: 'string', required: true, enum: ACTIONS, description: 'Research action.' },
      canvas: { type: 'string', description: 'Canvas id or name (omit for current canvas).' },
      path: { type: 'string', description: 'Relative path inside research directory.' },
      content: { type: 'string', description: 'Note/file text content.' },
      title: { type: 'string', description: 'Title.' },
      query: { type: 'string', description: 'Search query (supports fielded filters).' },
      key: { type: 'string', description: 'Literature citeKey or note target.' },
      doi: { type: 'string', description: 'DOI identifier.' },
      source: { type: 'string', enum: ['openalex', 'crossref', 'arxiv', 'pubmed', 's2', 'doi'], description: 'Academic search source.' },
      style: { type: 'string', enum: ['gbt7714', 'gbt7714-ay', 'apa', 'ieee', 'mla', 'chicago'], description: 'Citation style.' },
      format: { type: 'string', description: 'Export format (pdf|latex|word|markdown|bibtex|ris|csl-json).' },
      template: { type: 'string', description: 'LaTeX template (ctex-gbt7714|ieee|generic).' },
      slug: { type: 'string', description: 'Slide deck slug.' },
      script: { type: 'string', description: 'Slide Markdown script content.' },
      text: { type: 'string', description: 'Raw bibliography text to parse/import.' },
      limit: { type: 'number', description: 'Max results.' },
      items: { type: 'array', items: { type: 'object', additionalProperties: true }, description: 'Literature items.' },
      item: { type: 'object', additionalProperties: true, description: 'Single literature item or patch.' },
      matrix: { type: 'object', additionalProperties: true, description: 'Synthesis matrix object.' },
      cards: { type: 'array', items: { type: 'object', additionalProperties: true }, description: 'Flashcards array.' },
      files: { type: 'object', additionalProperties: true, description: 'Custom Remotion TSX file tree ({ "Composition.tsx": "..." }).' },
      props: { type: 'object', additionalProperties: true, description: 'Remotion render props.' },
      width: { type: 'number', description: 'Video width (default 1920).' },
      height: { type: 'number', description: 'Video height (default 1080).' },
      fps: { type: 'number', description: 'Video fps (default 30).' },
      durationSeconds: { type: 'number', description: 'Video duration in seconds.' },
      durationInFrames: { type: 'number', description: 'Video duration in frames.' },
      narrationPath: { type: 'string', description: 'Optional narration audio path.' },
      outputPath: { type: 'string', description: 'Optional output MP4/export path inside research root.' },
      crf: { type: 'number', description: 'H.264 CRF quality.' },
      jpegQuality: { type: 'number', description: 'Frame JPEG quality.' },
      data: { type: 'object', additionalProperties: true, description: 'Extra action payload.' },
      options: { type: 'object', additionalProperties: true, description: 'Extra options.' },
    },
    timeoutMs: 600000,
    output: {
      schema: { type: 'object', additionalProperties: true },
      render: (_args, value) => [{ type: 'text', text: JSON.stringify(value) }],
    },
    async execute(args, exec) {
      const action = String((args && args.action) || 'status')
      return rpc(action, args || {}, exec, 600000)
    },
  }))
}
