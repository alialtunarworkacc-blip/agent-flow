import type { FileChange, FileEdit, FileStatus, GitFile, GitSnap } from '../types'

// What changed on disk this session: line diffs for the edits the tools make,
// git's view of the working tree for everything else, and the text a comment
// on a change becomes in the prompt box. Pure functions; the hooks call them.

export type Op = { t: ' ' | '-' | '+'; s: string }

const MAX_CELLS = 250_000

// A longest-common-subsequence line diff; past MAX_CELLS of table it degrades to
// "all old lines out, all new lines in", which still counts right.
export function lineOps(a: string[], b: string[]): Op[] {
  const n = a.length
  const m = b.length
  if (n * m > MAX_CELLS) return [...a.map(s => ({ t: '-' as const, s })), ...b.map(s => ({ t: '+' as const, s }))]
  const W = m + 1
  const dp = new Uint32Array((n + 1) * W)
  for (let i = n - 1; i >= 0; i--) {
    for (let j = m - 1; j >= 0; j--) {
      dp[i * W + j] = a[i] === b[j] ? (dp[(i + 1) * W + j + 1] ?? 0) + 1 : Math.max(dp[(i + 1) * W + j] ?? 0, dp[i * W + j + 1] ?? 0)
    }
  }
  const ops: Op[] = []
  let i = 0
  let j = 0
  while (i < n && j < m) {
    if (a[i] === b[j]) {
      ops.push({ t: ' ', s: a[i] ?? '' })
      i++
      j++
    } else if ((dp[(i + 1) * W + j] ?? 0) >= (dp[i * W + j + 1] ?? 0)) {
      ops.push({ t: '-', s: a[i] ?? '' })
      i++
    } else {
      ops.push({ t: '+', s: b[j] ?? '' })
      j++
    }
  }
  while (i < n) ops.push({ t: '-', s: a[i++] ?? '' })
  while (j < m) ops.push({ t: '+', s: b[j++] ?? '' })
  return ops
}

// Unified-diff hunks from ops, numbered from where the compared windows start.
export function hunksOf(ops: Op[], oldStart: number, newStart: number, context = 3): string {
  const changed = ops.map((o, i) => (o.t === ' ' ? -1 : i)).filter(i => i >= 0)
  if (changed.length === 0) return ''
  const groups: [number, number][] = []
  for (const i of changed) {
    const g = groups.at(-1)
    if (g && i - g[1] <= 2 * context + 1) g[1] = i
    else groups.push([i, i])
  }
  const oldNo: number[] = []
  const newNo: number[] = []
  let o = oldStart
  let nn = newStart
  for (const op of ops) {
    oldNo.push(o)
    newNo.push(nn)
    if (op.t !== '+') o++
    if (op.t !== '-') nn++
  }
  const out: string[] = []
  for (const [s0, e0] of groups) {
    const s = Math.max(0, s0 - context)
    const e = Math.min(ops.length - 1, e0 + context)
    const slice = ops.slice(s, e + 1)
    const oc = slice.filter(x => x.t !== '+').length
    const nc = slice.filter(x => x.t !== '-').length
    out.push(`@@ -${oldNo[s] ?? oldStart},${oc} +${newNo[s] ?? newStart},${nc} @@`)
    for (const x of slice) out.push(`${x.t}${x.s}`)
  }
  return out.join('\n')
}

export type Counted = { diff: string; add: number; del: number }

const count = (ops: Op[]) => ({ add: ops.filter(x => x.t === '+').length, del: ops.filter(x => x.t === '-').length })
// a file's trailing newline ends its last line; it is not a line of its own
const lines = (text: string) => (text === '' ? [] : text.replace(/\n$/, '').split('\n'))
export const countLines = (text: string) => lines(text).length

// The net of a file against its state when the session began: what the list
// shows for files git cannot count. Null when the pair is too big to compare.
export function netOf(first: string, now: string): { add: number; del: number } | null {
  if (first === '') return { add: lines(now).length, del: 0 }
  const a = lines(first).length
  const b = lines(now).length
  if (a * b > MAX_CELLS) return null
  const c = textDiff(first, now)
  return { add: c.add, del: c.del }
}

// A whole file before and after (Write): one diff, or counts alone when huge.
export function textDiff(before: string, after: string): Counted {
  const a = lines(before)
  const b = lines(after)
  if (a.length * b.length > MAX_CELLS) {
    const shown = b.slice(0, 60).map(s => `+${s}`)
    return { add: b.length, del: a.length, diff: [`@@ -1,${a.length} +1,${b.length} @@`, ...shown, ...(b.length > 60 ? [`+… (${b.length - 60} more lines)`] : [])].join('\n') }
  }
  const ops = lineOps(a, b)
  return { ...count(ops), diff: hunksOf(ops, 1, 1) }
}

// One Edit: the window of the file around the replaced text, so the hunk carries
// real line numbers; with no file text, the two strings alone.
export function editDiff(before: string, oldS: string, newS: string, replaceAll: boolean): Counted {
  const idx = before.indexOf(oldS)
  if (idx < 0 || oldS === '') {
    const ops = lineOps(lines(oldS), lines(newS))
    return { ...count(ops), diff: hunksOf(ops, 1, 1) }
  }
  const occurrences = replaceAll ? before.split(oldS).length - 1 : 1
  const after = replaceAll ? before.split(oldS).join(newS) : before.slice(0, idx) + newS + before.slice(idx + oldS.length)
  if (replaceAll && lines(before).length * lines(after).length <= MAX_CELLS) return textDiff(before, after)
  const line = before.slice(0, idx).split('\n').length
  const pad = 3
  const from = Math.max(1, line - pad)
  const oldLines = lines(before)
  const newLines = lines(after)
  const oldWin = oldLines.slice(from - 1, line - 1 + lines(oldS).length + pad)
  const newWin = newLines.slice(from - 1, line - 1 + lines(newS).length + pad)
  const ops = lineOps(oldWin, newWin)
  const c = count(ops)
  return { add: c.add * occurrences, del: c.del * occurrences, diff: hunksOf(ops, from, from) }
}

// ── git ──

// git quotes a path holding a control character, a quote, a backslash or (core.quotepath, on by
// default) any non-ASCII byte: "…\303\274…" with \t \n \" \\ and octal bytes, which are UTF-8.
export function unquotePath(p: string): string {
  if (p.length < 2 || !p.startsWith('"') || !p.endsWith('"')) return p
  const bytes: number[] = []
  const enc = new TextEncoder()
  const body = p.slice(1, -1)
  for (let i = 0; i < body.length; i++) {
    const ch = body[i] ?? ''
    if (ch !== '\\') {
      bytes.push(...enc.encode(ch))
      continue
    }
    const next = body[++i] ?? ''
    const octal = /^[0-7]{3}/.exec(body.slice(i, i + 3))
    if (octal) {
      bytes.push(Number.parseInt(octal[0], 8))
      i += 2
    } else bytes.push(...enc.encode(({ t: '\t', n: '\n', r: '\r', a: '\x07', b: '\b', f: '\f', v: '\v' } as Record<string, string>)[next] ?? next))
  }
  return new TextDecoder().decode(new Uint8Array(bytes))
}

// `a/{old => new}/f`, `a/{ => sub}/f`, `a/{old => }/f` (the empty side leaves a doubled slash) and `a => b`
const renamedPath = (p: string) =>
  p
    .replace(/\{[^}]* => ([^}]*)\}/g, '$1')
    .replace(/^.* => /, '')
    .replace(/\/{2,}/g, '/')

export function parseNumstat(out: string): Record<string, { add: number; del: number }> {
  const map: Record<string, { add: number; del: number }> = {}
  for (const line of out.split('\n')) {
    const [a, d, ...rest] = line.split('\t')
    if (a === undefined || d === undefined || rest.length === 0) continue
    map[renamedPath(unquotePath(rest.join('\t')))] = { add: a === '-' ? 0 : Number(a), del: d === '-' ? 0 : Number(d) }
  }
  return map
}

export function parseNameStatus(out: string): Record<string, GitFile['status']> {
  const map: Record<string, GitFile['status']> = {}
  for (const line of out.split('\n')) {
    const parts = line.split('\t')
    const code = parts[0]?.[0]
    const path = unquotePath(parts.at(-1) ?? '')
    if (!code || !path) continue
    map[path] = code === 'A' ? 'A' : code === 'D' ? 'D' : code === 'R' || code === 'C' ? 'R' : 'M'
  }
  return map
}

export const emptySnap = (): GitSnap => ({ root: '', branch: '', at: 0, files: {}, untracked: {} })

const BINARY_EXT = new Set(['png', 'jpg', 'jpeg', 'gif', 'webp', 'bmp', 'ico', 'icns', 'pdf', 'zip', 'gz', 'tgz', 'bz2', 'xz', '7z', 'jar', 'war', 'woff', 'woff2', 'ttf', 'otf', 'eot', 'mp3', 'mp4', 'mov', 'wav', 'ogg', 'webm', 'pptx', 'docx', 'xlsx', 'sqlite', 'db', 'pyc', 'so', 'dylib', 'dll', 'exe', 'bin', 'heic'])
export const isBinaryName = (name: string) => BINARY_EXT.has((name.split('.').at(-1) ?? '').toLowerCase())

// Files whose git counts moved between two snapshots: what a Bash call changed.
export function movedSince(prev: GitSnap, next: GitSnap): { rel: string; add: number; del: number }[] {
  const out: { rel: string; add: number; del: number }[] = []
  for (const [rel, f] of Object.entries(next.files)) {
    const p = prev.files[rel]
    if (p && p.add === f.add && p.del === f.del) continue
    out.push({ rel, add: Math.max(0, f.add - (p?.add ?? 0)), del: Math.max(0, f.del - (p?.del ?? 0)) })
  }
  for (const [rel, n] of Object.entries(next.untracked)) if (!(rel in prev.untracked)) out.push({ rel, add: Math.max(0, n), del: 0 })
  return out
}

// ── the list ──

const nameOf = (p: string) => p.split('/').filter(Boolean).at(-1) ?? p
const dirOf = (p: string) => (p.includes('/') ? p.slice(0, p.lastIndexOf('/')) : '')
export const shortHome = (p: string) => p.replace(/^\/Users\/[^/]+/, '~').replace(/^\/home\/[^/]+/, '~')

const statusOf = (s: GitFile['status']): FileStatus => (s === 'A' ? 'new' : s === 'D' ? 'del' : 'mod')

// The branch's changes as a "Changes" list shows them: every file the working
// tree differs from HEAD in (staged, unstaged, untracked), plus every file a
// tool of this session edited outside the repository. Files this session
// touched come first, newest first; the rest follow by path.
export function buildFiles(edits: Record<string, FileEdit[]>, git: GitSnap, nets: Record<string, { add: number; del: number }> = {}): FileChange[] {
  const byPath = new Map<string, FileChange>()
  const root = git.root
  const abs = (rel: string) => (root ? `${root}/${rel}` : rel)
  const entry = (path: string, rel: string, status: FileStatus, add: number, del: number): FileChange => {
    const inGit = Boolean(root) && path.startsWith(`${root}/`)
    return { path, rel, name: nameOf(rel), dir: dirOf(rel), root: inGit ? root : dirOf(path), inGit, status, add, del, edits: [], lastAt: 0, touched: false }
  }
  for (const [rel, f] of Object.entries(git.files)) byPath.set(abs(rel), entry(abs(rel), rel, statusOf(f.status), f.add, f.del))
  for (const [rel, n] of Object.entries(git.untracked)) byPath.set(abs(rel), entry(abs(rel), rel, 'new', Math.max(0, n), 0))
  for (const [path, list] of Object.entries(edits)) {
    if (list.length === 0) continue
    const have = byPath.get(path)
    const rel = root && path.startsWith(`${root}/`) ? path.slice(root.length + 1) : shortHome(path)
    // outside git the count is the net since the session began when known, else the edits summed
    const sum = nets[path] ?? list.reduce((acc, e) => ({ add: acc.add + e.add, del: acc.del + e.del }), { add: 0, del: 0 })
    const fresh = list[0]?.tool === 'Write' && list[0].del === 0
    const row = have ?? entry(path, rel, fresh ? 'new' : 'mod', sum.add, sum.del)
    if (have && !have.inGit) {
      row.add = sum.add
      row.del = sum.del
    }
    row.edits = list
    row.touched = true
    row.lastAt = Math.max(row.lastAt, ...list.map(e => e.at))
    byPath.set(path, row)
  }
  return [...byPath.values()].sort((x, y) => (x.touched !== y.touched ? (x.touched ? -1 : 1) : x.touched ? y.lastAt - x.lastAt : x.rel.localeCompare(y.rel)))
}

// ── to the prompt box ──

// A reference opens the text: "12:" or "12-15:", the colon followed by a space or the end. So
// "10:30 meeting" is plain text, not line 10. A reversed range ("15-12:") reads as 12-15.
const LINE_REF = /^\s*(\d+)(?:\s*[-–]\s*(\d+))?\s*:(?=\s|$)\s*([\s\S]*)$/

const SHOWN_LINES = 40
const SHOWN_LINES_ALL = 120

const refOf = (raw: string) => {
  const m = LINE_REF.exec(raw)
  if (!m) return null
  const a = Number(m[1])
  const b = Number(m[2] ?? m[1])
  return { from: Math.min(a, b), to: Math.max(a, b), body: m[3] ?? '' }
}

// a comment that says something: "12: " alone is a reference with nothing to say
export const hasBody = (raw: string) => (refOf(raw)?.body ?? raw).trim() !== ''

// a fence one backtick longer than any run inside, so quoted code cannot close it early
const fenceFor = (text: string) => '`'.repeat(Math.max(3, ...(text.match(/`+/g) ?? []).map(r => r.length + 1)))

const fenced = (rows: string[], more: number) => {
  const body = [...rows, ...(more > 0 ? [`… (+${more} more lines)`] : [])].join('\n')
  const fence = fenceFor(body)
  return `${fence}diff\n${body}\n${fence}`
}

// The lines of a hunk a "12:" or "12-15:" reference names, by the new file's
// numbering; removed lines by the old one.
export function quoteLines(diff: string, from: number, to: number): string[] {
  const out: string[] = []
  let o = 0
  let n = 0
  for (const line of diff.split('\n')) {
    const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(line)
    if (h) {
      o = Number(h[1])
      n = Number(h[2])
      continue
    }
    const t = line[0]
    // "\ No newline at end of file" belongs to the line before it and has no number
    if (t === '\\') continue
    if (t === '+') {
      if (n >= from && n <= to) out.push(line)
      n++
    } else if (t === '-') {
      if (o >= from && o <= to) out.push(line)
      o++
    } else {
      if (n >= from && n <= to) out.push(line)
      o++
      n++
    }
  }
  return out
}

export function commentText(file: FileChange, diff: string, raw: string): string {
  const r = refOf(raw)
  const body = (r ? r.body : raw).trim()
  const ref = r ? `${file.rel}:${r.from}${r.to !== r.from ? `-${r.to}` : ''}` : file.rel
  const all = r ? quoteLines(diff, r.from, r.to) : diff.split('\n')
  const quoted = all.slice(0, SHOWN_LINES)
  const block = quoted.length ? `\n${fenced(quoted, all.length - quoted.length)}\n` : '\n'
  return `${r ? 'About line' : 'About the change in'} \`${ref}\`:${block}${body}`.trimEnd()
}

export function diffText(file: FileChange, diff: string): string {
  const all = diff.split('\n')
  return `The change in \`${file.rel}\`:\n${fenced(all.slice(0, SHOWN_LINES_ALL), all.length - SHOWN_LINES_ALL)}`
}
