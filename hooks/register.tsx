import { atom, read, update } from 'claude-code'
import type { EngineInterface, Register } from 'claude-code'

import { renderDesktop } from './desktop'
import type { Seen } from './desktop'
import { buildFiles, commentText, countLines, diffText, editDiff, emptySnap, hasBody, isBinaryName, movedSince, netOf, parseNameStatus, parseNumstat, shortHome, textDiff, unquotePath } from './files'
import type { AgentRow, CtxDetails, CtxKind, FileChange, FileEdit, FileRowProps, FilesProps, FilesState, FlowEvent, FlowView, GitSnap, HistoryTask, JarLayer, JarProps, ListEntry, SystemPrompt, LimitRow, Usage, WfRow } from '../types'

const PANE = 'agent-flow'
const TITLE = 'Agent flow'
const MAX_EVENTS = 700
const PREVIEW = 600

const events = atom({ plugin: 'agent-flow', key: 'events' } as const, [] as FlowEvent[])
const agents = atom({ plugin: 'agent-flow', key: 'agents' } as const, {} as Record<string, AgentRow>)
const usage = atom({ plugin: 'agent-flow', key: 'usage' } as const, { window: 0, measuredAt: 0, categories: [] } as Usage)
const system = atom({ plugin: 'agent-flow', key: 'system' } as const, { sections: [], tools: [] } as SystemPrompt)
const view = atom({ plugin: 'agent-flow', key: 'view' } as const, { mode: 'live', key: '' } as FlowView)
// the row whose drawer the terminal pane has open
const drawer = atom({ plugin: 'agent-flow', key: 'drawer' } as const, '')
// the files tab: what the tools wrote, what git sees now and saw at the start, what is open
const edits = atom({ plugin: 'agent-flow', key: 'edits' } as const, {} as Record<string, FileEdit[]>)
// each edited file's net change against how it stood when first touched
const nets = atom({ plugin: 'agent-flow', key: 'nets' } as const, {} as Record<string, { add: number; del: number }>)
// a file's text before its first edit this session, to net the later ones against
// null: the baseline was let go (too big, or the oldest past FIRST_TEXT_CHARS), so no net is kept for it
const firstText = new Map<string, string | null>()
const git = atom({ plugin: 'agent-flow', key: 'git' } as const, emptySnap())
const FILES0: FilesState = { tab: 'flow', path: '', edit: -1, diffFor: '', diff: '', flash: '' }
const files = atom({ plugin: 'agent-flow', key: 'files' } as const, FILES0)
// the comment as typed so far: kept here so a redraw mid-sentence keeps it
let draft = ''

const HISTORY_KEY = 'history'
const HISTORY_MAX = 40

// What the desktop drawing already showed, so only new things fly and fade in.
const desktopSeen: Seen = { rows: new Set(), layers: new Set(), isPrimed: false }

// ── Tools, as people recognise them ────────────────────────────────────────

type ToolLook = { icon: string; verb: string }

const TOOL_LOOK: Record<string, ToolLook> = {
  Bash: { icon: '💻', verb: 'Running' },
  PowerShell: { icon: '💻', verb: 'Running' },
  Read: { icon: '📖', verb: 'Reading' },
  Write: { icon: '📝', verb: 'Writing' },
  Edit: { icon: '📝', verb: 'Editing' },
  NotebookEdit: { icon: '📝', verb: 'Editing' },
  Grep: { icon: '🔎', verb: 'Searching' },
  Glob: { icon: '📁', verb: 'Finding files' },
  WebFetch: { icon: '🌐', verb: 'Reading' },
  WebSearch: { icon: '🌐', verb: 'Searching the web for' },
  Skill: { icon: '📚', verb: 'Opening skill' },
  ToolSearch: { icon: '🧰', verb: 'Loading tool' },
  TodoWrite: { icon: '📋', verb: 'Updating plan' },
  Agent: { icon: '🤖', verb: 'Subagent running' },
  Task: { icon: '🤖', verb: 'Subagent running' },
  AskUserQuestion: { icon: '🙋', verb: 'Asking you' },
  SendMessage: { icon: '📨', verb: 'Sending message' },
}

const lookOf = (tool: string | undefined): ToolLook =>
  (tool ? TOOL_LOOK[tool] : undefined) ?? (tool?.startsWith('mcp__') ? { icon: '🧩', verb: 'Running' } : { icon: '🔧', verb: 'Running' })

const ctxKindOf = (category: string): CtxKind => {
  const n = category.toLowerCase()
  if (n.includes('message')) return 'conv'
  if (n.includes('memory')) return 'mem'
  if (n.includes('prompt')) return 'sys'
  return 'defs'
}

// Window kinds come from the engine (`five_hour`, `seven_day`, `seven_day_<model>`): the weekly
// all-models window leads, per-model windows follow, the 5-hour window last.
const limitLabel = (kind: string) =>
  kind === 'seven_day' ? 'All models' : kind === 'five_hour' ? '5 hours' : kind.replace(/^seven_day_?/, '').replace(/_/g, ' ').replace(/^./, c => c.toUpperCase()) || kind
const limitOrder = (kind: string) => (kind === 'seven_day' ? 0 : kind === 'five_hour' ? 2 : 1)
const limitRows = (windows: readonly { kind: string; percentUsed: number; resetsAt?: string }[]): LimitRow[] =>
  [...windows]
    .filter(w => Number.isFinite(w.percentUsed))
    .sort((a, b) => limitOrder(a.kind) - limitOrder(b.kind))
    .map(w => {
      const parsed = w.resetsAt ? new Date(w.resetsAt) : undefined
      const at = parsed && !Number.isNaN(parsed.getTime()) ? parsed : undefined
      const time = at ? at.toLocaleTimeString('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }) : ''
      const day = at && w.kind !== 'five_hour' ? `${at.toLocaleDateString('en-US', { weekday: 'short' })} ` : ''
      return { label: limitLabel(w.kind), percent: Math.min(100, Math.max(0, Math.round(w.percentUsed))), reset: `${day}${time}`.trim() }
    })

const categoryLabel = (category: string) => {
  const n = category.toLowerCase()
  if (n.includes('message')) return 'conversation'
  if (n.includes('memory')) return 'memory'
  if (n.includes('system prompt')) return 'system'
  if (n.includes('mcp')) return 'MCP tools'
  if (n.includes('agent')) return 'agents'
  if (n.includes('skill')) return 'skill'
  if (n.includes('tool')) return 'tool definitions'
  return category
}

const CATEGORY_INFO = (category: string) => {
  const n = category.toLowerCase()
  if (n.includes('message')) return 'Everything said in this session so far: your messages, the agent\'s replies and tool results. This layer grows with the task; compaction shrinks it most.'
  if (n.includes('memory')) return 'CLAUDE.md and memory files. Project rules and remembered facts; sent to the model with every request.'
  if (n.includes('system prompt')) return "Claude Code's system prompt: working rules, environment info, tool-use instructions. Sent to the model with every request."
  if (n.includes('mcp')) return 'Tool definitions of connected MCP servers (names and schemas). The model learns these tools from them.'
  if (n.includes('agent')) return "Custom agent types the Agent tool advertises, with their descriptions. The model knows which subagent it can call from here."
  if (n.includes('skill')) return "The list of installed skills with short descriptions. The model knows which skill it can open from here."
  if (n.includes('tool')) return 'Definitions of the built-in tools (Read, Bash, Edit…). Sent to the model with every request; it learns the tools from them.'
  return `${category}: the part sitting in context (same measure as /context).`
}

// a path that still runs long after the home fold keeps its last two parts
const shortPath = (p: string) => {
  const s = shortHome(p)
  const parts = s.split('/').filter(Boolean)
  return s.length <= 44 || parts.length <= 3 ? s : `…/${parts.slice(-2).join('/')}`
}

const describeCategory = (category: string, d: CtxDetails | undefined, sys: SystemPrompt | undefined, tasks: string[]) => {
  const n = category.toLowerCase()
  const lines: string[] = []
  if (n.includes('message')) {
    lines.push(`Tasks in this session (${tasks.length}):`, ...tasks.slice(-30).map((t, i) => `${Math.max(0, tasks.length - 30) + i + 1}. ${clip(flat(t), 90)}`))
  } else if (n.includes('memory')) {
    for (const f of d?.memory ?? []) lines.push(`📄 ${shortHome(f.path)} · ${f.type} · ${fmtTokens(f.tokens)}`, ...f.text.split('\n').slice(0, 14).map(l => `   ${l}`), '')
  } else if (n.includes('system prompt')) {
    for (const sec of sys?.sections ?? []) lines.push(`▸ ${sec.id} · ~${fmtTokens(sec.tokens)}`, ...sec.text.split('\n').slice(0, 16).map(l => `   ${l}`), '')
  } else if (n.includes('mcp')) {
    const by = new Map<string, { tokens: number; names: string[]; lazy: number }>()
    for (const t of d?.mcp ?? []) {
      const g = by.get(t.server) ?? { tokens: 0, names: [], lazy: 0 }
      g.tokens += t.tokens
      g.names.push(t.name.split('__').at(-1) ?? t.name)
      if (!t.loaded) g.lazy += 1
      by.set(t.server, g)
    }
    for (const [server, g] of by) lines.push(`🧩 ${server} · ${g.names.length} ${g.names.length === 1 ? 'tool' : 'tools'} · ${fmtTokens(g.tokens)}${g.lazy ? ` · ${g.lazy} load on demand` : ''}`, `   ${g.names.slice(0, 24).join(', ')}${g.names.length > 24 ? ' …' : ''}`)
  } else if (n.includes('agent')) {
    for (const a of d?.agents ?? []) lines.push(`🤖 ${a.type} · ${a.source} · ${fmtTokens(a.tokens)}`)
  } else if (n.includes('skill')) {
    for (const sk of d?.skills ?? []) lines.push(`📚 ${sk.name} · ${sk.source} · ${fmtTokens(sk.tokens)}`)
  } else if (n.includes('tool')) {
    const names = (sys?.tools ?? []).filter(t => !t.startsWith('mcp__'))
    if (names.length) lines.push(`${names.length} ${names.length === 1 ? 'tool' : 'tools'}:`, names.join(', '))
  }
  return lines.length ? `${CATEGORY_INFO(category)}\n\n${lines.join('\n')}` : CATEGORY_INFO(category)
}

const CONTEXT_LABEL: Record<string, string> = {
  nested_memory: 'memory file',
  memory: 'memory',
  skill_listing: 'skill list',
  queued_command: 'queued prompt',
  todo_reminder: 'todo reminder',
  total_tokens_reminder: 'token counter',
  edited_text_file: 'edited file notice',
  date_change: 'date changed',
  'hook-context': 'hook output',
  note: 'plugin note',
  delivery: 'incoming message',
}

const contextLabel = (name: string | undefined, door: string, text: string) => {
  const key = name ?? door
  const known = CONTEXT_LABEL[key]
  if (known) return known
  if (text.trimStart().startsWith('<system-reminder>')) return 'system reminder'
  return key.replace(/[_-]+/g, ' ')
}

// ── Small helpers ──────────────────────────────────────────────────────────

let seq = 0
// a Client the engine unmounted stays dead under its key until a reload, so a
// fault remounts it under a new one; a few a minute at most, never a loop
let jarGen = 0
let jarFaults: number[] = []
// The plugin's own bookkeeping must never stop a tool, a reply or a measure: a failure in it is dropped.
const swallow = () => undefined
const newId = (prefix: string) => `${prefix}-${Date.now().toString(36)}-${(seq++).toString(36)}`

const flat = (text: string) => text.replace(/\s+/g, ' ').trim()
const clip = (text: string, n: number) => (text.length > n ? `${text.slice(0, n)}…` : text)
// what the drawer shows of something the model got whole: say how much is cut
const clipShown = (text: string, n: number) => (text.length > n ? `${text.slice(0, n)}\n… (+${text.length - n} more characters; the model got all of it)` : text)
// the same for a git diff, which the model never received
const clipDiff = (text: string, n: number) => (text.length > n ? `${text.slice(0, n)}\n… (+${text.length - n} more characters)` : text)
// a stored or shown reason: one sentence, never a whole reply
const WHY_MAX = 140
// the first sentence ends at a terminator followed by a space, a few characters in ("Ok. Now…" goes on)
const firstSentence = (text: string) => {
  const line = flat(text)
  for (const m of line.matchAll(/[.!?:](\s|$)/g)) if (m.index >= 12) return clip(line.slice(0, m.index), WHY_MAX)
  return clip(line, WHY_MAX)
}

const approxTokens = (chars: number) => Math.round(chars / 4)
const fmtTokens = (n: number) => (n < 1000 ? `${n}` : n >= 999_500 ? `${(n / 1_000_000).toFixed(1)}M` : n >= 9950 ? `${Math.round(n / 1000)}k` : `${(n / 1000).toFixed(1)}k`)
const fmtMs = (ms: number) => {
  const secs = Math.round(ms / 1000)
  if (secs >= 60) return `${Math.floor(secs / 60)}m ${secs % 60}s`
  return ms >= 9500 ? `${Math.round(ms / 1000)}s` : ms >= 1000 ? `${(ms / 1000).toFixed(1)}s` : `${ms}ms`
}

const fileName = (p: string) => p.split('/').filter(Boolean).at(-1) ?? p

const describeCall = (tool: string, input: Record<string, unknown>): string => {
  const s = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '')
  switch (tool) {
    case 'Bash':
      return s('description') || s('command')
    case 'Read':
    case 'Write':
    case 'Edit':
    case 'NotebookEdit':
      return fileName(s('file_path') || s('notebook_path'))
    case 'Grep':
    case 'Glob':
      return `"${s('pattern')}"`
    case 'Agent':
    case 'Task':
      return s('description')
    case 'WebFetch':
      return s('url').replace(/^https?:\/\//, '')
    case 'WebSearch':
    case 'ToolSearch':
      return `"${s('query')}"`
    case 'Skill':
      return s('skill')
    default: {
      const first = Object.values(input).find(v => typeof v === 'string')
      return typeof first === 'string' ? first : ''
    }
  }
}

const inputText = (tool: string, input: Record<string, unknown>) => {
  const s = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '')
  if (tool === 'Bash') return s('command')
  if (tool === 'Read') return `${s('file_path')}${input.offset !== undefined ? ` (line ${String(input.offset)}+)` : ''}`
  if (tool === 'Edit') return `${s('file_path')}\n− ${clip(s('old_string'), 160)}\n+ ${clip(s('new_string'), 160)}`
  if (tool === 'Write') return `${s('file_path')} (${s('content').length} chars)`
  if (tool === 'Agent' || tool === 'Task') return s('prompt')
  return JSON.stringify(input)
}

const blocksText = (content: readonly unknown[]) =>
  content
    .map(b => {
      const block = b as { type?: string; text?: string; content?: unknown }
      if (block.type === 'text' && typeof block.text === 'string') return block.text
      if (typeof block.content === 'string') return block.content
      return ''
    })
    .join('\n')

const RESERVED = new Set(['tool', 'tool_use_id', 'consent', 'agentId', 'requestMeta'])

// A Client's props past 100,000 serialized characters are refused and the pane
// draws empty, so the terminal pane gets only the open drawer's texts (the
// Client posts which row that is). The desktop SVG has no way to ask, so it
// gets them all, fitted: long texts cut, then the oldest rows give up their
// drawer contents, then the oldest rows themselves.
const PROPS_BUDGET = 90000
const ROW_TEXT = 4000
const TRIMMED = '(panel limit: this older step\'s content is not shown; newer steps keep theirs)'

function fitProps(p: JarProps): JarProps {
  if (JSON.stringify(p).length <= PROPS_BUDGET) return p
  p.layers = p.layers.map(l => ({ ...l, info: clipShown(l.info, 1200) }))
  p.rows = p.rows.map(r => ({ ...r, label: clip(r.label, 200), input: clipShown(r.input, ROW_TEXT), output: clipShown(r.output, ROW_TEXT) }))
  let total = JSON.stringify(p).length
  for (const r of p.rows) {
    if (total <= PROPS_BUDGET) break
    total -= JSON.stringify(r.input).length + JSON.stringify(r.output).length - 2 - JSON.stringify(TRIMMED).length
    r.input = ''
    r.output = TRIMMED
  }
  while (total > PROPS_BUDGET && p.rows.length > 1) total -= JSON.stringify(p.rows.shift()).length + 1
  return p
}

// The Files tab under the same ceiling: first the reasons are clipped, then the open diff is cut
// (its head stays), then rows are dropped from the end and `more` says how many, so the list never
// looks complete when it is not.
function fitFiles(p: FilesProps): FilesProps {
  const size = () => JSON.stringify(p).length
  if (size() <= PROPS_BUDGET) return p
  if (p.file.diff.length > FILES_DIFF_FIT) {
    const at = Math.max(0, p.file.diff.lastIndexOf('\n', FILES_DIFF_FIT))
    p.file = { ...p.file, diff: `${p.file.diff.slice(0, at)}\n… (+${p.file.diff.length - at} more characters not shown in the panel)` }
  }
  let total = size()
  let keep = p.rows.length
  while (total > PROPS_BUDGET && keep > 0) total -= JSON.stringify(p.rows[--keep]).length + 1
  p.more += p.rows.length - keep
  p.rows = p.rows.slice(0, keep)
  return p
}

// ── Files: the tools' edits and git's view ─────────────────────────────────

const FILE_TOOLS = new Set(['Edit', 'Write', 'NotebookEdit'])
const MAX_EDITS = 300
const DIFF_CAP = 16000
const UNTRACKED_READS = 40
const GIT_MS = 8000
// the Files tab's props share the 100,000-character ceiling of any Client's: the same budget, and the
// shrinking steps (the open diff cut, then the last rows dropped, said so on screen)
const FILES_DIFF_FIT = 20000
// what the model's first-touch baselines may hold in all, for netting later edits against
const FIRST_TEXT_CHARS = 4_000_000

// the model's own words for what it is doing now: the text of the current step
const whyNow = (all: FlowEvent[]) => {
  const step = [...all].reverse().find(ev => ev.kind === 'step' && ev.agentId === undefined)
  const reply = [...all].reverse().find(ev => ev.kind === 'reply' && ev.agentId === undefined && (!step || ev.at >= step.at))
  return reply ? firstSentence(reply.detail) : ''
}
const taskNo = (all: FlowEvent[]) => all.filter(ev => ev.kind === 'prompt' && ev.agentId === undefined).length

const rememberFirst = (path: string, text: string) => {
  firstText.set(path, text.length > FIRST_TEXT_CHARS ? null : text)
  let held = 0
  for (const t of firstText.values()) held += t?.length ?? 0
  for (const [k, t] of firstText) {
    if (held <= FIRST_TEXT_CHARS) break
    if (t === null || k === path) continue
    held -= t.length
    firstText.set(k, null)
  }
}

const recordEdit = ($: EngineInterface, path: string, edit: FileEdit) =>
  update($, edits, map => {
    const next = { ...(map ?? {}) }
    next[path] = [...(next[path] ?? []), { ...edit, why: clip(edit.why, WHY_MAX) }].slice(-MAX_EDITS)
    return next
  })

// A file tool succeeded: its diff, and the file's net change against how it stood when first touched.
async function trackEdit($: EngineInterface, c: { tool: string; filePath: string; before: string; id: string; started: number; input: Record<string, unknown> }) {
  const { tool, filePath, before } = c
  const s = (k: string) => (typeof c.input[k] === 'string' ? (c.input[k] as string) : '')
  const all = (await read($, events)) ?? []
  const d = tool === 'Edit' ? editDiff(before, s('old_string'), s('new_string'), c.input.replace_all === true) : tool === 'Write' ? textDiff(before, s('content')) : textDiff('', s('new_source'))
  await recordEdit($, filePath, { id: c.id, at: c.started, tool, add: d.add, del: d.del, why: whyNow(all), task: taskNo(all), diff: clipDiff(d.diff, DIFF_CAP) })
  if (!firstText.has(filePath)) rememberFirst(filePath, before)
  // the file as it stands now; unreadable, or with no baseline kept, the edits' own sum stays the count
  const after = await $.fs.read(filePath).then(t => String(t)).catch(() => null)
  const base = firstText.get(filePath)
  const net = after === null || base == null ? null : netOf(base, after)
  if (net) await update($, nets, map => ({ ...(map ?? {}), [filePath]: net }))
  else if (base == null) await update($, nets, map => Object.fromEntries(Object.entries(map ?? {}).filter(([k]) => k !== filePath)))
}

async function snapGit($: EngineInterface): Promise<GitSnap> {
  const run = (argv: string[], cwd?: string) => $.process.run(argv, cwd ? { cwd, timeoutMs: GIT_MS } : { timeoutMs: GIT_MS })
  const top = await run(['git', 'rev-parse', '--show-toplevel', '--abbrev-ref', 'HEAD']).catch(() => undefined)
  if (!top || top.exitCode !== 0) return emptySnap()
  const [root = '', branch = ''] = top.stdout.trim().split('\n')
  if (!root) return emptySnap()
  const [num, names, others] = await Promise.all([run(['git', 'diff', '--numstat', 'HEAD'], root), run(['git', 'diff', '--name-status', 'HEAD'], root), run(['git', 'ls-files', '--others', '--exclude-standard'], root)])
  const counts = num.exitCode === 0 ? parseNumstat(num.stdout) : {}
  const status = names.exitCode === 0 ? parseNameStatus(names.stdout) : {}
  const tracked: GitSnap['files'] = {}
  for (const [rel, c] of Object.entries(counts)) tracked[rel] = { ...c, status: status[rel] ?? 'M' }
  // an untracked file is counted once and the count kept, until a tool writes it again; an unknown
  // count (-1: too big, unreadable, out of read budget) is tried again at the next measure
  const prevSnap = await read($, git)
  const known = prevSnap?.untracked ?? {}
  const editMap = (await read($, edits)) ?? {}
  const untracked: GitSnap['untracked'] = {}
  let reads = 0
  for (const rel of others.exitCode === 0 ? others.stdout.split('\n').filter(Boolean).map(unquotePath) : []) {
    const seen = known[rel]
    const rewritten = (editMap[`${root}/${rel}`] ?? []).some(ed => ed.at > (prevSnap?.at ?? 0))
    if (seen !== undefined && seen >= 0 && !rewritten) untracked[rel] = seen
    else if (isBinaryName(rel) || reads++ >= UNTRACKED_READS) untracked[rel] = -1
    else
      untracked[rel] = await $.fs
        .stat(`${root}/${rel}`)
        .then(st => (st.size > 400_000 ? -1 : $.fs.read(`${root}/${rel}`).then(t => countLines(String(t)))))
        .catch(() => -1)
  }
  return { root, branch, at: Date.now(), files: tracked, untracked }
}

// one measure at a time; a trigger that lands mid-measure runs once more after
let measuring = false
let measureAgain: { tool: string; why: string } | null = null
async function measureGit($: EngineInterface, trigger: { tool: string; why: string } | null) {
  if (measuring) {
    if (trigger) measureAgain = trigger
    return
  }
  measuring = true
  try {
    const prev = (await read($, git)) ?? emptySnap()
    const next = await snapGit($)
    await update($, git, () => next)
    // a Bash call (or the turn) changed files no tool hook saw: git's delta is their edit
    if (trigger && !FILE_TOOLS.has(trigger.tool) && next.root && prev.at > 0) {
      const all = (await read($, events)) ?? []
      for (const mv of movedSince(prev, next)) {
        if (mv.add === 0 && mv.del === 0) continue
        await recordEdit($, `${next.root}/${mv.rel}`, { id: newId('e'), at: Date.now(), tool: trigger.tool, add: mv.add, del: mv.del, why: trigger.why, task: taskNo(all), diff: '' })
      }
    }
  } catch {
    // git is a convenience: without it the tab still lists the tools' own edits
  } finally {
    measuring = false
    const again = measureAgain
    measureAgain = null
    if (again) void measureGit($, again)
  }
}

let diffLoading = ''
// the fetched git diff is good for one file at one state of it: a new edit or a new git snapshot makes it stale
const diffKeyOf = (f: FileChange, snap: GitSnap) => `${f.path}\0${snap.at}\0${f.edits.at(-1)?.id ?? ''}`

async function loadGitDiff($: EngineInterface, f: FileChange, snap: GitSnap) {
  const root = snap.root
  const diffKey = diffKeyOf(f, snap)
  if (diffLoading === diffKey) return
  diffLoading = diffKey
  try {
    const argv = f.status === 'new' && !snap.files[f.rel] ? ['git', 'diff', '--no-index', '--', '/dev/null', f.rel] : ['git', 'diff', 'HEAD', '--', f.rel]
    const r = await $.process.run(argv, { cwd: root, timeoutMs: GIT_MS }).catch(() => undefined)
    const text = r ? r.stdout.split('\n').filter(l => !/^(diff --git|index |--- |\+\+\+ |new file mode|deleted file mode|old mode|new mode)/.test(l)).join('\n').trim() : ''
    await update($, files, v => ({ ...(v ?? FILES0), diffFor: diffKey, diff: clipDiff(text, 40000) }))
  } finally {
    diffLoading = ''
  }
}

const setFiles = ($: EngineInterface, fields: Partial<FilesState>) => update($, files, v => ({ ...(v ?? FILES0), ...fields }))

// which file and which of its diffs the tab shows, from the atoms
async function filesView($: EngineInterface) {
  const [editMap, gitNow, fs, netMap] = await Promise.all([read($, edits), read($, git), read($, files), read($, nets)])
  const snap = gitNow ?? emptySnap()
  const changed = buildFiles(editMap ?? {}, snap, netMap ?? {})
  const st = fs ?? FILES0
  const sel = changed.find(f => f.path === st.path)
  const editIx = sel ? (st.edit < 0 ? Math.max(0, sel.edits.length - 1) : Math.min(st.edit, sel.edits.length)) : 0
  const fromGit = Boolean(sel) && (editIx >= (sel?.edits.length ?? 0) || !sel?.edits[editIx]?.diff)
  const fresh = Boolean(sel) && st.diffFor === diffKeyOf(sel as FileChange, snap)
  const diff = sel ? (fromGit ? (fresh ? st.diff : '') : (sel.edits[editIx]?.diff ?? '')) : ''
  const needsGit = Boolean(sel && fromGit && sel.inGit && !fresh && snap.root)
  return { changed, st, sel, editIx, fromGit, diff, needsGit, snap }
}

// appends to the prompt box and says what happened, for the tab's footer
async function toBox($: EngineInterface, text: string) {
  try {
    const cur = await $.prompt.read().catch(() => ({ text: '', cursor: 0 }))
    const r = await $.prompt.fill({ text: `${cur.text && !cur.text.endsWith('\n') ? '\n' : ''}${text}`, mode: 'append' })
    return r.isFilled ? 'Added to the chat box ✓' : 'The chat box cannot be written to right now'
  } catch (err) {
    return `Could not write to the chat box: ${clip(String(err instanceof Error ? err.message : err), 80)}`
  }
}

const clockOf = (at: number) => {
  const d = new Date(at)
  const pad = (n: number) => String(n).padStart(2, '0')
  return `${pad(d.getHours())}:${pad(d.getMinutes())}`
}

const EMPTY_FILE: FilesProps['file'] = { path: '', name: '', where: '', status: '', add: 0, del: 0, why: '', whyMeta: '', edits: [], editIx: 0, hasGit: false, diff: '', isLoading: false }

// ── State writers ──────────────────────────────────────────────────────────

async function push($: EngineInterface, ev: FlowEvent) {
  return update($, events, list => [...(list ?? []), ev].slice(-MAX_EVENTS))
}

async function patch($: EngineInterface, id: string, fields: Partial<FlowEvent>) {
  return update($, events, list => (list ?? []).map(ev => (ev.id === id ? { ...ev, ...fields } : ev)))
}

function resetFlow($: EngineInterface) {
  return Promise.all([update($, events, () => []), update($, agents, () => ({}))])
}

// ── From events to the waterfall ───────────────────────────────────────────
// The current task (the last prompt and all it set off) becomes rows on a
// time axis; what each row poured into the context becomes a jar layer.

type Built = { rows: WfRow[]; layers: JarLayer[]; layerAt: Record<string, number>; start: number; doneAt: number; doneLabel: string; olderQuests: number }

const buildTask = (all: FlowEvent[], agentMap: Record<string, AgentRow>, promptId?: string): Built => {
  const prompts = all.filter(ev => ev.kind === 'prompt' && ev.agentId === undefined)
  const last = (promptId ? prompts.find(p => p.id === promptId) : undefined) ?? prompts.at(-1)
  const index = last ? prompts.indexOf(last) : -1
  const start = last?.at ?? all[0]?.at ?? Date.now()
  const end = prompts[index + 1]?.at ?? Number.POSITIVE_INFINITY
  const task = all.filter(ev => ev.at >= start && ev.at < end)
  const agentByCall = new Map(Object.values(agentMap).map(a => [a.toolUseId, a]))
  const rows: WfRow[] = []
  const layers: JarLayer[] = []
  const layerAt: Record<string, number> = {}
  const pour = (id: string, ctx: CtxKind, label: string, tok: number, info: string, at: number) => {
    const same = layers.find(l => l.id === id)
    if (same) {
      same.tok += tok
      return
    }
    layers.push({ id, ctx, label, tok, base: false, info })
    layerAt[id] = at
  }
  const row = (ev: FlowEvent, fields: Partial<WfRow>): WfRow => ({
    id: ev.id,
    kind: 'tool',
    icon: lookOf(ev.tool).icon,
    name: ev.label,
    label: ev.detail,
    ctx: 'tool',
    status: ev.status,
    t0: ev.at - start,
    dur: ev.status === 'run' ? -1 : (ev.ms ?? 0),
    tok: ev.tokens ?? 0,
    ms: ev.ms !== undefined ? fmtMs(ev.ms) : '',
    input: ev.input ?? '',
    output: ev.preview ?? '',
    inSub: false,
    layerId: '',
    ...fields,
  })

  type Step = { think: WfRow; text: string; reply?: FlowEvent; hasTools: boolean; note?: WfRow }
  const steps: Step[] = []
  let doneAt = 0
  let doneLabel = ''
  for (const ev of task) {
    if (ev.agentId !== undefined) continue
    const step = steps.at(-1)
    if (ev.kind === 'prompt') {
      const id = `ask-${ev.id}`
      rows.push(row(ev, { id, kind: 'prompt', icon: '💬', name: 'Task', label: flat(ev.detail), ctx: 'conv', dur: 0, input: ev.detail, output: ev.detail, layerId: id }))
      pour(id, 'conv', 'task', ev.tokens ?? 0, ev.detail, ev.at)
    } else if (ev.kind === 'step') {
      const think = row(ev, { kind: 'think', icon: '🧠', name: 'Thinking', label: '', ctx: 'conv', input: ev.input ?? ev.detail, output: ev.preview ?? '' })
      rows.push(think)
      steps.push({ think, text: '', hasTools: false })
    } else if (ev.kind === 'reply' && step) {
      step.text = step.text ? `${step.text}\n${ev.detail}` : ev.detail
      step.reply = ev
    } else if (ev.kind === 'tool' || ev.kind === 'agent') {
      if (step) step.hasTools = true
      const agent = ev.kind === 'agent' ? agentByCall.get(ev.id) : undefined
      const r = row(ev, ev.kind === 'agent' ? { kind: 'agent', icon: '🤖', ctx: 'agent', status: agent?.status ?? ev.status, dur: agent && agent.status === 'run' ? -1 : (ev.ms ?? 0) } : {})
      if (r.tok > 0) {
        r.layerId = r.id
        pour(r.id, r.ctx, ev.kind === 'agent' ? r.name : r.label.length <= 14 ? r.label : r.name, r.tok, `${r.name} ${r.label}`, ev.at)
      }
      rows.push(r)
      if (agent) {
        for (const s of all.filter(x => x.agentId === agent.id && (x.kind === 'tool' || x.kind === 'agent'))) {
          rows.push(row(s, { kind: 'sub', inSub: true }))
        }
      }
    } else if (ev.kind === 'context' || ev.kind === 'compact') {
      const holder = step ?? { think: rows[0] as WfRow, text: '', hasTools: false }
      if (holder.note) {
        holder.note.tok += ev.tokens ?? 0
        holder.note.output += `\n· ${ev.label}: ${flat(ev.preview ?? '')}`
        holder.note.label = `the engine added ${holder.note.output.split('\n').length} things`
      } else {
        holder.note = row(ev, { id: `note-${ev.id}`, kind: 'note', icon: '📎', name: 'Reminder', label: `the engine added 1 thing: ${ev.label}`, ctx: 'note', dur: 0, input: '(added by the engine on its own)', output: `· ${ev.label}: ${flat(ev.preview ?? '')}`, layerId: 'notes' })
        rows.push(holder.note)
        if (!step) steps.push(holder)
      }
      pour('notes', 'note', 'reminders', ev.tokens ?? 0, 'Reminders the engine adds on its own', ev.at)
    } else if (ev.kind === 'done') {
      doneAt = ev.at
      doneLabel = ev.label
    }
  }
  // a step's own words name it; a step that only wrote text was the answer
  const out: WfRow[] = []
  for (const r of rows) {
    out.push(r)
    const step = steps.find(s => s.think === r)
    if (!step) continue
    if (step.hasTools) {
      r.label = step.text ? firstSentence(step.text) : 'picked a tool'
      if (r.tok > 0) {
        r.layerId = r.id
        pour(r.id, 'conv', 'written by the model', r.tok, r.output, r.t0 + start)
      }
    } else if (step.text && step.reply) {
      r.label = 'wrote the reply'
      r.tok = 0
      const reply = row(step.reply, { kind: 'reply', icon: '💡', name: 'Reply', label: firstSentence(step.text), ctx: 'conv', dur: 0, tok: step.reply.tokens ?? 0, input: '(written by the model)', output: step.text, layerId: step.reply.id })
      out.push(reply)
      pour(step.reply.id, 'conv', 'reply', reply.tok, step.text, step.reply.at)
    } else if (r.status === 'run') r.label = ''
    if (!r.output) r.output = step.text
  }
  layers.sort((a, b) => (layerAt[a.id] ?? 0) - (layerAt[b.id] ?? 0))
  return { rows: out, layers, layerAt, start, doneAt, doneLabel, olderQuests: Math.max(0, index) }
}

// ── The hooks ──────────────────────────────────────────────────────────────

export const register: Register = on => {
  on('session.start', async ($, e, next) => {
    await $.command.register({ name: 'agent-flow', description: 'Open the agent flow in a side panel: moves, tools, context jar' })
    void $.ui.open({ id: PANE, title: TITLE })
    // the branch's changes as the session opens, so the tab is full from its first draw
    void snapGit($)
      .then(snap => update($, git, () => snap))
      .catch(() => undefined)
    return next(e)
  })

  on('command.run', { command: 'agent-flow' }, async $ => {
    await $.ui.open({ id: PANE, title: TITLE })
    return { text: 'Agent flow panel opened.' }
  })

  on('session.append', async ($, e, next) => {
    const stored = await next(e)
    try {
    const text = blocksText(e.message.content)
    const base = { at: Date.now(), agentId: e.agentId, status: 'ok' as const, tokens: approxTokens(text.length), preview: clipShown(text, PREVIEW) }
    if (e.door === 'prompt' && !e.message.isMeta && e.agentId === undefined) {
      await push($, { ...base, id: newId('p'), kind: 'prompt', label: 'Task', detail: text || '(only an image or attachment was sent)' })
    } else if (e.door === 'attachment' || e.door === 'hook-context' || e.door === 'note' || e.door === 'delivery' || (e.door === 'prompt' && e.message.isMeta)) {
      if (text.length > 0) await push($, { ...base, id: newId('c'), kind: 'context', label: contextLabel(e.message.name, e.door, text), detail: text })
    } else if (e.door === 'compaction') {
      await push($, { ...base, id: newId('k'), kind: 'compact', label: 'compaction', detail: 'the older conversation was summarized' })
    } else if (e.door === 'response' && e.message.role === 'assistant' && text.trim().length > 0) {
      await push($, { ...base, id: newId('r'), kind: 'reply', label: 'Reply', detail: text })
    }
    } catch {
      // the plugin's own bookkeeping: a failure in it never reaches the session
    }
    return stored
  }).catch(($, e, next) => next(e))

  on('turn.step', async function* ($, e, next) {
    const id = newId('s')
    const started = Date.now()
    const base = `model: ${e.model}${e.effort !== undefined ? `\neffort: ${e.effort}` : ''}\nmessages sent: ${e.messageCount}`
    await push($, { id, at: started, kind: 'step', agentId: e.agentId, label: 'Thinking', detail: e.model, input: base, status: 'run' }).catch(swallow)
    let settled = false
    try {
      const stream = next(e)
      let thinking = ''
      for await (const chunk of stream) {
        if (chunk.kind === 'thinking') thinking += chunk.text
        yield chunk
      }
      const result = await stream.result
      await (async () => {
        const u = result.usage
        const sent = u ? u.input_tokens + u.cache_read_input_tokens + u.cache_creation_input_tokens : 0
        const wrote: string[] = [u ? `the model produced ${fmtTokens(u.output_tokens)} tokens; all of them are added to the conversation.` : 'no reply came']
        if (thinking) wrote.push('', '💭 THOUGHT', clip(thinking.trim(), 2500))
        if (result.answer) wrote.push('', '✍ WROTE', clip(result.answer.trim(), 1500))
        for (const use of result.toolUses) wrote.push('', `🔧 TOOL REQUESTED · ${use.name}`, clip(JSON.stringify(use.input, null, 1), 400))
        await patch($, id, {
          status: 'ok',
          ms: Date.now() - started,
          tokens: u?.output_tokens ?? 0,
          preview: wrote.join('\n'),
          input: u ? `${base}\n\ncontext sent: ${fmtTokens(sent)} tokens\n  from cache: ${fmtTokens(u.cache_read_input_tokens)}\n  newly read: ${fmtTokens(u.input_tokens + u.cache_creation_input_tokens)}` : base,
        })
      })().catch(swallow)
      settled = true
      return result
    } catch (err) {
      settled = true
      await patch($, id, { status: 'err', ms: Date.now() - started, preview: `request failed: ${clip(String(err instanceof Error ? err.message : err), 300)}` }).catch(swallow)
      throw err
    } finally {
      // Esc closes the stream mid-answer: neither branch above runs
      if (!settled) await patch($, id, { status: 'err', ms: Date.now() - started, preview: 'cut off: stopped before the reply finished; what arrived so far stays in the conversation.' }).catch(swallow)
    }
  })

  on('tool.call', async ($, e, next) => {
    const input: Record<string, unknown> = {}
    for (const [k, v] of Object.entries(e as unknown as Record<string, unknown>)) if (!RESERVED.has(k)) input[k] = v
    const tool = String(e.tool)
    const isAgent = tool === 'Agent' || tool === 'Task'
    const id = e.tool_use_id ?? newId('t')
    const started = Date.now()
    const s = (k: string) => (typeof input[k] === 'string' ? (input[k] as string) : '')
    const filePath = FILE_TOOLS.has(tool) ? s('file_path') || s('notebook_path') : ''
    // the file as it stood, so the edit's hunk carries its real line numbers
    let before = ''
    await push($, {
      id,
      at: started,
      kind: isAgent ? 'agent' : 'tool',
      agentId: e.agentId,
      tool,
      label: isAgent ? (typeof input.subagent_type === 'string' ? input.subagent_type : 'subagent') : tool.startsWith('mcp__') ? (tool.split('__')[2] ?? tool) : tool,
      detail: describeCall(tool, input),
      input: clip(inputText(tool, input), PREVIEW),
      status: 'run',
    }).catch(swallow)
    if (filePath) before = await $.fs.read(filePath).then(t => String(t)).catch(() => '')
    let ran: Awaited<ReturnType<typeof next>>
    try {
      ran = await next(e)
    } catch (err) {
      await patch($, id, { status: 'err', ms: Date.now() - started, preview: `error while the tool ran: ${clip(String(err instanceof Error ? err.message : err), 300)}` }).catch(swallow)
      throw err
    }
    // from here on only the plugin's own bookkeeping: whatever fails in it, the tool's result goes through
    try {
    const failed = ran.deny !== undefined || ran.isError === true
    if (filePath && !failed) await trackEdit($, { tool, filePath, before, id, started, input })
    if ((filePath || tool === 'Bash') && !failed) {
      const why = whyNow((await read($, events)) ?? []) || describeCall(tool, input)
      void measureGit($, { tool, why })
    }
    const raw = ran.result === undefined || typeof ran.result === 'string' ? '' : JSON.stringify(ran.result)
    const isImage = /"type":"image"|"media_type":"image|base64/.test(raw)
    const text = ran.text || ran.deny || (typeof ran.result === 'string' ? ran.result : '')
    const out = text || (isImage ? '' : raw)
    await patch($, id, {
      status: failed ? 'err' : 'ok',
      ms: Date.now() - started,
      tokens: approxTokens(out.length),
      preview: isImage && !text ? '🖼 image returned: the model sees it as a picture; with no text, the token count cannot be estimated.' : out ? clipShown(out, PREVIEW) : '(the tool returned an empty result)',
    })
    } catch {
      // the plugin's own bookkeeping: a failure in it never reaches the session
    }
    return ran
  }).catch(($, e, next) => next(e))

  on('agent.spawn', async ($, e, next) => {
    const spawned = await next(e)
    try {
    if (spawned.agentId !== undefined) {
      const agentId = spawned.agentId
      await update($, agents, map => ({
        ...(map ?? {}),
        [agentId]: { id: agentId, toolUseId: e.tool_use_id, type: e.subagentType, description: e.description, status: 'run' as const, startedAt: Date.now() },
      }))
    }
    } catch {
      // the plugin's own bookkeeping: a failure in it never reaches the session
    }
    return spawned
  }).catch(($, e, next) => next(e))

  on('turn.complete', async ($, e, next) => {
    const done = await next(e)
    await (async () => {
      const agentId = e.agentId
      if (agentId !== undefined) {
        await update($, agents, map => {
          const row = map?.[agentId]
          if (!row) return map ?? {}
          return { ...map, [agentId]: { ...row, status: e.reason === 'answer' ? ('ok' as const) : ('err' as const), endedAt: Date.now() } }
        })
        return
      }
      // the turn is over: anything of the main loop still "running" never got its answer
      await update($, events, list =>
        (list ?? []).map(ev => (ev.status === 'run' && ev.agentId === undefined && ev.kind !== 'agent' ? { ...ev, status: 'err' as const, preview: ev.preview || 'the turn ended but no result came (cut off or cancelled).' } : ev)),
      )
      void measureGit($, { tool: 'git', why: 'git saw a difference at the end of the turn' })
      await push($, {
        id: newId('d'),
        at: Date.now(),
        kind: 'done',
        label: e.reason === 'answer' ? 'Completed' : e.reason === 'aborted' ? 'Stopped' : 'Incomplete',
        detail: e.reason,
        status: e.reason === 'answer' ? 'ok' : 'err',
      })
      try {
        const t = buildTask((await read($, events)) ?? [], (await read($, agents)) ?? {})
        const prompt = t.rows.find(r => r.kind === 'prompt')
        if (prompt) {
          const entry: HistoryTask = {
            id: prompt.id,
            at: t.start,
            title: clip(prompt.label, 120),
            durMs: Date.now() - t.start,
            tok: t.layers.reduce((n, l) => n + l.tok, 0),
            tools: t.rows.filter(r => r.kind === 'tool' || r.kind === 'sub').length,
            ok: e.reason === 'answer',
            rows: t.rows.slice(-40).map(r => ({ ...r, label: clip(r.label, 90), input: '', output: '' })),
          }
          const kept = ((await $.store.get(HISTORY_KEY)) as HistoryTask[] | undefined) ?? []
          await $.store.set(HISTORY_KEY, [...kept.filter(h => h.id !== entry.id), entry].slice(-HISTORY_MAX))
        }
      } catch {
        // the history is a convenience; a failed write never touches the turn
      }
    })().catch(swallow)
    return done
  })

  // the system prompt and the tools as the last request sent them
  on('prompt.compose', async ($, e, next) => {
    const composed = await next(e)
    try {
      const sections = composed.sections.map(sec => ({ id: sec.id, text: clip(sec.text, 4000), tokens: approxTokens(sec.text.length) }))
      const tools = [...e.tools]
      const prev = await read($, system)
      const sig = (x: SystemPrompt) => `${x.sections.map(sec => `${sec.id}:${sec.tokens}`).join(',')}|${x.tools.length}`
      if (!prev || sig(prev) !== sig({ sections, tools })) await update($, system, () => ({ sections, tools }))
    } catch {
      // a missing system snapshot only leaves the jar's description shorter
    }
    return composed
  })

  // the pane asks to show another task, the list of them, or one drawer's texts
  on('ui.message', async ($, e, next) => {
    if (e.element === 'files') {
      const d = (e.data ?? {}) as { tab?: string; open?: string; back?: boolean; pick?: number; copy?: boolean; send?: boolean; line?: number }
      if (typeof d.tab === 'string') await setFiles($, { tab: d.tab === 'files' ? 'files' : 'flow', flash: '' })
      else if (typeof d.open === 'string') {
        draft = ''
        await setFiles($, { path: d.open, edit: -1, diffFor: '', diff: '', flash: '' })
      } else if (d.back) {
        draft = ''
        await setFiles($, { path: '', diffFor: '', diff: '', flash: '' })
      }
      else if (typeof d.pick === 'number') await setFiles($, { edit: d.pick, flash: '' })
      else if (typeof d.line === 'number') {
        draft = `${d.line}: `
        await setFiles($, { flash: `Line ${d.line} selected · write your comment, ⏎ adds it to the chat` })
      } else if (d.copy || d.send) {
        const v = await filesView($)
        if (v.sel && d.copy) await setFiles($, { flash: await $.ui.copy({ text: v.sel.path, surface: e.surface }).then(() => 'Path copied ✓').catch(() => 'Could not copy') })
        if (v.sel && d.send) await setFiles($, { flash: await toBox($, diffText(v.sel, v.diff)) })
      }
      return {}
    }
    if (e.element !== 'jar') return next(e)
    const data = (e.data ?? {}) as { nav?: string; open?: string; sel?: string; tab?: string }
    if (typeof data.tab === 'string') {
      const tab = data.tab === 'files' ? ('files' as const) : ('flow' as const)
      await update($, files, v => ({ ...(v ?? FILES0), tab, flash: '' }))
      return {}
    }
    if (typeof data.sel === 'string') {
      await update($, drawer, () => data.sel ?? '')
      return {}
    }
    const all = (await read($, events)) ?? []
    const ids = all.filter(ev => ev.kind === 'prompt' && ev.agentId === undefined).map(ev => `s:${ev.id}`)
    const cur = (await read($, view)) ?? { mode: 'live', key: '' }
    const live = { mode: 'live' as const, key: '' }
    let nextView: FlowView = cur
    if (data.open) nextView = data.open === ids.at(-1) ? live : { mode: 'task', key: data.open }
    else if (data.nav === 'live') nextView = live
    else if (data.nav === 'list') nextView = cur.mode === 'list' ? live : { mode: 'list', key: cur.key }
    else if (data.nav === 'prev' || data.nav === 'next') {
      const at = cur.mode === 'task' && ids.includes(cur.key) ? ids.indexOf(cur.key) : ids.length - 1
      const to = Math.max(0, Math.min(ids.length - 1, at + (data.nav === 'prev' ? -1 : 1)))
      nextView = to === ids.length - 1 ? live : { mode: 'task', key: ids[to] ?? '' }
    }
    await update($, view, () => nextView)
    return {}
  })

  on('session.measure', async ($, e, next) => {
    const measured = await next(e)
    await (async () => {
      const detail = await $.session.usage({ breakdown: 'summary' })
      const breakdown = detail.context.breakdown
      const prevDetails = (await read($, usage))?.details
      const memory = await Promise.all(
        (breakdown?.memoryFiles ?? []).slice(0, 8).map(async f => {
          const known = prevDetails?.memory.find(m => m.path === f.path && m.tokens === f.tokens)
          if (known) return known
          const text = await $.fs.read(f.path).then(t => clip(String(t), 1500)).catch(() => '')
          return { path: f.path, type: f.type, tokens: f.tokens, text }
        }),
      )
      const details: CtxDetails = {
        memory,
        skills: (breakdown?.skills?.skillFrontmatter ?? []).map(sk => ({ name: sk.name, source: String(sk.pluginName ?? sk.source), tokens: sk.tokens })),
        mcp: (breakdown?.mcpTools ?? []).map(t => ({ name: t.name, server: t.serverName, tokens: t.tokens, loaded: t.isLoaded })),
        agents: (breakdown?.agents ?? []).map(a => ({ type: a.agentType, source: a.source, tokens: a.tokens })),
      }
      await update($, usage, () => ({
        details,
        tokens: e.context.tokens,
        window: e.context.window,
        percent: e.context.percent,
        usd: e.cost?.usd,
        limits: limitRows(e.rateLimits),
        threshold: breakdown?.autoCompactThreshold,
        measuredAt: Date.now(),
        categories: (breakdown?.categories ?? []).filter(c => c.kind === 'used' && c.tokens > 0).map(c => ({ name: c.name, tokens: c.tokens })),
      }))
    })().catch(swallow)
    return measured
  })

  on('session.end', async ($, e, next) => {
    if (e.reason === 'clear') {
      await resetFlow($)
      await update($, edits, () => ({}))
      await update($, nets, () => ({}))
      firstText.clear()
      draft = ''
      await update($, files, () => FILES0)
    }
    return next(e)
  })

  // ── Drawing ──────────────────────────────────────────────────────────────

  on('ui.fault', ($, e, next) => {
    const at = Date.now()
    jarFaults = [...jarFaults.filter(t => at - t < 60_000), at]
    if (e.requestId === PANE && jarFaults.length <= 3) jarGen++
    return next(e)
  })

  on('ui.render', { component: 'Pane', requestId: PANE }, async ($, e) => {
    const table = $.ui.resolve(e)
    const { Box, Text } = table
    const Client = 'Client' in table ? table.Client : undefined
    const [list, agentMapRaw, use, sys, shownView, openRow, editMap, gitNow, fs, netMap] = await Promise.all([
      read($, events),
      read($, agents),
      read($, usage),
      read($, system),
      read($, view),
      read($, drawer),
      read($, edits),
      read($, git),
      read($, files),
      read($, nets),
    ])
    const changed = buildFiles(editMap ?? {}, gitNow ?? emptySnap(), netMap ?? {})
    const tabState = fs ?? FILES0
    const all = list ?? []
    const agentMap = agentMapRaw ?? {}
    const v = shownView ?? { mode: 'live', key: '' }
    const sessionPrompts = all.filter(ev => ev.kind === 'prompt' && ev.agentId === undefined)
    const history = ((await $.store.get(HISTORY_KEY).catch(() => undefined)) as HistoryTask[] | undefined) ?? []
    const archived = v.mode === 'task' && v.key.startsWith('h:') ? history.find(hst => `h:${hst.id}` === v.key) : undefined
    const live0 = buildTask(all, agentMap)
    const task: ReturnType<typeof buildTask> = archived
      ? { rows: archived.rows, layers: [], layerAt: {}, start: archived.at, doneAt: archived.at + archived.durMs, doneLabel: archived.ok ? 'Completed' : 'Incomplete', olderQuests: 0 }
      : v.mode === 'task' && v.key.startsWith('s:')
        ? buildTask(all, agentMap, v.key.slice(2))
        : live0
    const isPast = v.mode === 'task'
    const hasTask = all.length > 0 || Boolean(archived)

    // every task this pane knows: this session's, then those kept from earlier ones
    const hereIds = new Set(sessionPrompts.map(pr => `ask-${pr.id}`))
    const dayOf = (at: number) => new Date(at).toLocaleDateString('en-US', { day: 'numeric', month: 'short' })
    const listEntries: ListEntry[] =
      v.mode === 'list'
        ? [
            ...sessionPrompts
              .map((pr, i) => {
                const t = i === sessionPrompts.length - 1 ? live0 : buildTask(all, agentMap, pr.id)
                const tools = t.rows.filter(r => r.kind === 'tool' || r.kind === 'sub').length
                const dur = (t.doneAt || Date.now()) - t.start
                return { key: `s:${pr.id}`, title: clip(flat(pr.detail), 120), when: clockOf(pr.at), stats: `${fmtMs(dur)} · ${tools} ${tools === 1 ? 'tool' : 'tools'} · +${fmtTokens(t.layers.reduce((n, l) => n + l.tok, 0))}`, ok: !t.doneLabel || t.doneLabel.startsWith('Complete'), here: true, active: i === sessionPrompts.length - 1 && !t.doneAt }
              })
              .reverse(),
            ...history
              .filter(hst => !hereIds.has(hst.id))
              .reverse()
              .map(hst => ({ key: `h:${hst.id}`, title: hst.title, when: `${dayOf(hst.at)} ${clockOf(hst.at)}`, stats: `${fmtMs(hst.durMs)} · ${hst.tools} ${hst.tools === 1 ? 'tool' : 'tools'} · +${fmtTokens(hst.tok)}`, ok: hst.ok, here: false, active: false })),
          ]
        : []
    const pos = v.key.startsWith('s:') ? sessionPrompts.findIndex(pr => `s:${pr.id}` === v.key) : -1
    const viewTitle = archived
      ? `Archive · ${dayOf(archived.at)} ${clockOf(archived.at)}`
      : v.mode === 'task' && pos >= 0
        ? `Task ${pos + 1}/${sessionPrompts.length}`
        : v.mode === 'list'
          ? 'Tasks'
          : ''

    // the jar: the measured window as base layers, this task's pieces on top
    const win = use?.window || 200000
    const measuredAt = use?.measuredAt ?? 0
    const sinceMeasure = all.filter(ev => ev.at > measuredAt && ev.agentId === undefined).reduce((n, ev) => n + (ev.tokens ?? 0), 0)
    const live = (use?.tokens ?? 0) + sinceMeasure
    const taskMeasured = task.layers.filter(l => (task.layerAt[l.id] ?? 0) <= measuredAt).reduce((n, l) => n + l.tok, 0)
    const order: CtxKind[] = ['sys', 'defs', 'mem', 'conv']
    const cats = use?.categories ?? []
    const baseLayers: JarLayer[] =
      cats.length > 0
        ? cats
            .map((c, i) => {
              const ctx = ctxKindOf(c.name)
              const tok = ctx === 'conv' ? Math.max(0, c.tokens - taskMeasured) : c.tokens
              return { id: `base-${i}`, ctx, label: categoryLabel(c.name), tok, base: true, info: describeCategory(c.name, use?.details, sys, sessionPrompts.map(pr => pr.detail)) }
            })
            .filter(l => l.tok > 0)
            .reduce<JarLayer[]>((acc, l) => {
              const same = acc.find(x => x.label === l.label)
              if (same) same.tok += l.tok
              else acc.push(l)
              return acc
            }, [])
            .sort((a, b) => order.indexOf(a.ctx) - order.indexOf(b.ctx))
        : (use?.tokens ?? 0) > 0
          ? [{ id: 'base-all', ctx: 'conv' as const, label: 'context', tok: use?.tokens ?? 0, base: true, info: 'First measurement; the detailed breakdown arrives next turn.' }]
          : []

    // one sentence: what is happening now
    const running = [...all].reverse().find(ev => ev.status === 'run' && (ev.kind === 'tool' || ev.kind === 'agent'))
    const thinking = all.some(ev => ev.status === 'run' && ev.kind === 'step')
    const isDone = task.doneAt >= task.start && task.doneAt > 0
    const rows = task.rows
    const lastErr = [...rows].reverse().find(r => r.kind === 'tool' || r.kind === 'agent')
    const now: JarProps['now'] = isPast
      ? { icon: '↺', text: clip(flat(task.rows.find(r => r.kind === 'prompt')?.label ?? 'past task'), 80), state: task.doneLabel.startsWith('Complete') ? 'done' : 'err' }
      : running
      ? { icon: lookOf(running.tool).icon, text: `${running.agentId !== undefined ? 'Subagent · ' : ''}${lookOf(running.tool).verb} ${running.detail || running.label}`, state: 'work' }
      : thinking
        ? { icon: '🧠', text: 'Thinking, picking the next step', state: 'work' }
        : isDone
          ? { icon: '✓', text: `${task.doneLabel} · ${fmtMs(task.doneAt - task.start)}`, state: task.doneLabel.startsWith('Complete') ? 'done' : 'err' }
          : lastErr?.status === 'err'
            ? { icon: '⚠', text: `${lastErr.name} returned an error`, state: 'err' }
            : hasTask
              ? { icon: '⏳', text: 'Working', state: 'work' }
              : { icon: '💤', text: 'Waiting for a task', state: 'idle' }
    const writingNow = running && FILE_TOOLS.has(running.tool ?? '') ? ((running.input ?? '').split('\n')[0] ?? '') : ''
    const added = task.layers.reduce((n, l) => n + l.tok, 0)
    const count = (k: WfRow['kind']) => rows.filter(r => r.kind === k).length
    const foot = hasTask
      ? [
          ...([['thought', count('think')], ['tool', count('tool') + count('sub')], ['subagent', count('agent')]] as [string, number][]).filter(([, n]) => n > 0).map(([w, n]) => `${n} ${w}${n === 1 ? '' : 's'}`),
          `+${fmtTokens(added)} to context`,
          ...(isDone ? [`done in ${fmtMs(task.doneAt - task.start)}`] : []),
          ...(use?.usd !== undefined ? [`$${use.usd.toFixed(2)}`] : []),
        ].join(' · ')
      : 'The timeline starts with the first prompt.'

    if (tabState.tab === 'files' && Client && 'Input' in table && 'Button' in table) {
      const { Input, Button } = table
      const v = await filesView($)
      if (v.needsGit && v.sel) void loadGitDiff($, v.sel, v.snap).catch(swallow)
      const writing = writingNow
      const repoName = v.snap.root ? fileName(v.snap.root) : ''
      const rows: FileRowProps[] = v.changed.map(f => {
        const isNow = f.path === writing
        return {
          path: f.path,
          name: f.name,
          group: isNow ? 'Now' : !f.inGit ? `${shortPath(f.root)} · outside git` : f.dir || repoName || 'project root',
          status: isNow ? 'cur' : f.status,
          add: f.add,
          del: f.del,
          touched: f.touched,
          binary: isBinaryName(f.name),
        }
      })
      const sel = v.sel
      const edit = sel?.edits[v.editIx]
      const whyOf = edit ?? sel?.edits.at(-1)
      const bodyRows0 = e.props.scroll?.bodyRows ?? e.viewport?.rows ?? 30
      const canvasH = Math.max(14, bodyRows0 - (sel ? 3 : 0))
      const fp: FilesProps = {
        height: canvasH,
        now: { icon: now.icon, text: now.text, state: now.state },
        totals: { add: v.changed.reduce((n, f) => n + f.add, 0), del: v.changed.reduce((n, f) => n + f.del, 0) },
        rows,
        has: Boolean(sel),
        file: sel
          ? {
              path: sel.path,
              name: sel.name,
              where: sel.inGit ? sel.rel : shortPath(sel.path),
              status: sel.status,
              add: sel.add,
              del: sel.del,
              why: whyOf?.why ?? '',
              whyMeta: whyOf ? `${clockOf(whyOf.at)}${whyOf.task ? ` · Task ${whyOf.task}` : ''}` : '',
              edits: sel.edits.map(ed => ({ label: `${clockOf(ed.at)} ${ed.tool}`, add: ed.add, del: ed.del })),
              editIx: v.editIx,
              hasGit: sel.inGit,
              diff: v.diff,
              isLoading: v.needsGit,
            }
          : EMPTY_FILE,
        flash: tabState.flash,
        more: 0,
      }
      const comment = (text: string, immediate: boolean) => {
        if (!sel) return
        if (!hasBody(text)) {
          void setFiles($, { flash: 'Write a comment first' }).catch(swallow)
          return
        }
        const body = commentText(sel, v.diff, text)
        draft = ''
        if (immediate)
          void $.prompt
            .submit({ text: body, asUser: true })
            .then(() => setFiles($, { flash: 'Sent to Claude ✓' }))
            .catch((err: unknown) => setFiles($, { flash: `Could not send: ${clip(String(err instanceof Error ? err.message : err), 80)}` }))
        else void toBox($, body).then(msg => setFiles($, { flash: msg }))
      }
      return (
        <Box flexDirection="column" backgroundColor="#141518">
          <Client key={`files${jarGen || ''}`} module="./files-client.tsx" props={fitFiles(JSON.parse(JSON.stringify(fp)) as FilesProps)} width="100%" height={canvasH} />
          {sel ? (
            <Box paddingX={2} paddingBottom={1} gap={1} backgroundColor="#141518">
              <Box flexGrow={1}>
                <Input
                  key="comment"
                  value={draft}
                  placeholder="Your comment · for one line, start with its number: 12: …"
                  submitLabel="add to chat"
                  onInput={val => {
                    draft = val
                  }}
                  onSubmit={val => comment(val, false)}
                />
              </Box>
              <Button key="send-now" variant="primary" onPress={() => comment(draft, true)}>
                Send now
              </Button>
            </Box>
          ) : null}
        </Box>
      )
    }

    const bodyRows = e.props.scroll?.bodyRows ?? e.viewport?.rows ?? 30
    const full = JSON.parse(
      JSON.stringify({
        now,
        foot,
        pct: Math.round((live / win) * 100),
        used: `${fmtTokens(live)}/${fmtTokens(win)}`,
        window: win,
        liveTok: live,
        compactAt: use?.measuredAt ? (use.threshold ?? 0) : -1,
        limits: use?.limits ?? [],
        layers: [...baseLayers, ...task.layers],
        rows,
        nowMs: Math.max(0, (isDone || isPast ? task.doneAt || task.start : Date.now()) - task.start),
        isDone: isDone || isPast,
        olderQuests: task.olderQuests,
        height: Math.max(14, bodyRows),
        mode: v.mode,
        viewTitle,
        list: listEntries,
        isArchived: Boolean(archived),
        ioFor: '',
        filesCount: changed.length,
      }),
    ) as JarProps

    if (e.surface === 'desktop' && 'Svg' in table) {
      const { Svg, Button } = table
      return (
        <Box flexDirection="column">
          <Box paddingX={1} gap={1}>
            <Text color="#D97757" weight="bold">
              ✳ Agent flow
            </Text>
            <Box flexGrow={1} />
            <Button plain key="tab:files" hotkey="f" onPress={() => void update($, files, v => ({ ...(v ?? FILES0), tab: 'files' as const }))}>
              {`Files ${changed.length} ›`}
            </Button>
          </Box>
          <Svg source={renderDesktop(fitProps(full), desktopSeen, bodyRows * 20)} alt={`${now.text}. ${foot}`} isInteractive />
        </Box>
      )
    }
    const sel = openRow ?? ''
    const props = fitProps({
      ...full,
      rows: full.rows.map(r => (r.id === sel ? { ...r, input: clipShown(r.input, ROW_TEXT), output: clipShown(r.output, ROW_TEXT) } : { ...r, input: '', output: '' })),
      ioFor: sel,
    })
    if (!Client) {
      return (
        <Box flexDirection="column">
          <Text weight="bold">
            {now.icon} {now.text}
          </Text>
          <Text dimColor>{foot}</Text>
        </Box>
      )
    }
    return <Client key={`jar${jarGen || ''}`} module="./wf.tsx" props={props} width="100%" height={props.height} />
  })
}
