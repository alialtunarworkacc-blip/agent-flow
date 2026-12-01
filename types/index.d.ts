export type FlowKind = 'prompt' | 'step' | 'tool' | 'agent' | 'context' | 'compact' | 'reply' | 'done'

export type FlowStatus = 'run' | 'ok' | 'err'

export type FlowEvent = {
  id: string
  at: number
  kind: FlowKind
  agentId?: string
  tool?: string
  label: string
  detail: string
  input?: string
  preview?: string
  tokens?: number
  status: FlowStatus
  ms?: number
}

export type AgentRow = {
  id: string
  toolUseId: string
  type: string
  description: string
  status: FlowStatus
  startedAt: number
  endedAt?: number
}

export type CtxCategory = { name: string; tokens: number }

// What the window holds besides the conversation, as the engine itemises it.
export type CtxDetails = {
  memory: { path: string; type: string; tokens: number; text: string }[]
  skills: { name: string; source: string; tokens: number }[]
  mcp: { name: string; server: string; tokens: number; loaded: boolean }[]
  agents: { type: string; source: string; tokens: number }[]
}

// One rate-limit window as the panel draws it: a label, 0-100, and when it resets.
export type LimitRow = { label: string; percent: number; reset: string }

export type Usage = {
  limits?: LimitRow[]
  tokens?: number
  window: number
  percent?: number
  usd?: number
  threshold?: number
  measuredAt: number
  categories: CtxCategory[]
  details?: CtxDetails
}

// The system prompt as the last request sent it, and the tools it offered.
export type SystemPrompt = { sections: { id: string; text: string; tokens: number }[]; tools: string[] }

// Which task the pane shows: the live one, an earlier one, or the list of them.
export type FlowView = { mode: 'live' | 'task' | 'list'; key: string }

// A finished task kept across sessions, small enough for the plugin's store.
export type HistoryTask = { id: string; at: number; title: string; durMs: number; tok: number; tools: number; ok: boolean; rows: WfRow[] }

export type ListEntry = { key: string; title: string; when: string; stats: string; ok: boolean; here: boolean; active: boolean }

// The colour family a piece of context belongs to.
export type CtxKind = 'sys' | 'defs' | 'mem' | 'conv' | 'tool' | 'agent' | 'note'

// ── What the waterfall draws: plain JSON, no undefined fields ──

export type WfKind = 'prompt' | 'think' | 'tool' | 'agent' | 'sub' | 'note' | 'reply'

export type WfRow = {
  id: string
  kind: WfKind
  icon: string
  name: string
  label: string
  ctx: CtxKind
  status: FlowStatus
  // milliseconds from the task's start; dur -1 while it still runs
  t0: number
  dur: number
  tok: number
  ms: string
  input: string
  output: string
  inSub: boolean
  // the jar layer this row poured into, '' when none
  layerId: string
}

export type JarLayer = { id: string; ctx: CtxKind; label: string; tok: number; base: boolean; info: string }

export type JarProps = {
  now: { icon: string; text: string; state: 'work' | 'err' | 'done' | 'idle' }
  foot: string
  pct: number
  used: string
  window: number
  // tokens in the window now, and where auto-compaction starts (0: off, -1: not measured yet)
  liveTok: number
  compactAt: number
  limits: LimitRow[]
  layers: JarLayer[]
  rows: WfRow[]
  nowMs: number
  isDone: boolean
  olderQuests: number
  height: number
  mode: 'live' | 'task' | 'list'
  viewTitle: string
  list: ListEntry[]
  isArchived: boolean
  // the one row whose input/output the terminal pane was sent ('' none)
  ioFor: string
  // files changed this session, for the header's tab badge
  filesCount: number
}

// ── The files tab: what changed on disk this session ──

// One change a tool made (Edit/Write/NotebookEdit), or git saw after a Bash call.
export type FileEdit = {
  id: string
  at: number
  tool: string
  add: number
  del: number
  // the model's own sentence from the step that asked for it ('' none)
  why: string
  task: number
  // unified-diff hunks ('' when git supplies them on demand)
  diff: string
}

export type FileStatus = 'new' | 'mod' | 'del'

export type FileChange = {
  path: string
  rel: string
  name: string
  dir: string
  root: string
  inGit: boolean
  status: FileStatus
  add: number
  del: number
  edits: FileEdit[]
  lastAt: number
  // a tool of this session wrote it (else: dirty in the working tree from before)
  touched: boolean
}

export type GitFile = { add: number; del: number; status: 'A' | 'M' | 'D' | 'R' }

// The working tree as git last reported it, relative to HEAD.
export type GitSnap = {
  root: string
  branch: string
  at: number
  files: Record<string, GitFile>
  // untracked files and their line counts (-1 unknown)
  untracked: Record<string, number>
}

// ── What the files canvas draws: plain JSON, no undefined fields ──

export type FileRowProps = {
  path: string
  name: string
  group: string
  status: 'new' | 'mod' | 'del' | 'cur'
  add: number
  del: number
  // a tool of this session wrote it
  touched: boolean
  // an image or other binary: no lines to count or show
  binary: boolean
}

export type FileEditChip = { label: string; add: number; del: number }

export type FilesProps = {
  height: number
  now: { icon: string; text: string; state: 'work' | 'err' | 'done' | 'idle' }
  totals: { add: number; del: number }
  rows: FileRowProps[]
  // files past the last row that the panel's size limit left out (0: the list is whole)
  more: number
  // a file is open: `file` is its preview next to the list (wide pane) or the full-width diff
  has: boolean
  file: {
    path: string
    name: string
    where: string
    status: string
    add: number
    del: number
    why: string
    whyMeta: string
    edits: FileEditChip[]
    editIx: number
    hasGit: boolean
    diff: string
    isLoading: boolean
  }
  flash: string
}

export type FilesState = {
  tab: 'flow' | 'files'
  path: string
  // which of the file's edits is open; -1 the latest; edits.length the git diff
  edit: number
  // the git diff fetched for `diffFor`: a key of the file, the git snapshot and the file's latest edit, so it goes stale with any of them
  diffFor: string
  diff: string
  flash: string
}

declare module 'claude-code' {
  interface PluginState {
    'agent-flow': {
      events: FlowEvent[]
      agents: Record<string, AgentRow>
      usage: Usage
      system: SystemPrompt
      view: FlowView
      drawer: string
      edits: Record<string, FileEdit[]>
      nets: Record<string, { add: number; del: number }>
      git: GitSnap
      files: FilesState
    }
  }
}
