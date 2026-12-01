import type { ClientSurface } from 'claude-code'

import { Canvas, cellsOf, fit, mix, wrap } from './cells'
import type { Cell } from './cells'
import type { FilesProps } from '../types'

// The files tab. A wide pane splits: a flat one-line-per-file list on the left, the
// selected file's reason and tinted, numbered diff on the right. A narrow pane (or ⏎)
// shows the list or the diff alone, full width. Lines of the diff can be picked.

const TICK_MS = 400

const C = {
  bg: '#141518',
  panel: '#18191D',
  card: '#1C1E24',
  cardSel: '#242731',
  line: '#2A2C32',
  wall: '#45474E',
  fg: '#EDEAE4',
  dim: '#9A968F',
  faint: '#5E5C58',
  accent: '#D97757',
  ok: '#7FB89A',
  err: '#E07A6E',
  think: '#93B4E8',
  note: '#E6B85C',
  drawer: '#15161A',
  ink: '#141518',
  addBg: '#1A2B22',
  addFg: '#B9E3C6',
  delBg: '#2E1E1E',
  delFg: '#F2BDB5',
}

const STATUS: Record<FilesProps['rows'][number]['status'], string> = { new: C.ok, mod: C.note, del: C.err, cur: C.accent }

const noun = (n: number) => (n === 1 ? 'file' : 'files')
const SPLIT_AT = 100

type Ref = { props: FilesProps; cursor: number; lscroll: number; dscroll: number; hit: (string | undefined)[][]; lastFile: string; wide: boolean; full: boolean; asked: string }
type State = { tick: number; ref: Ref }

export default function Files(props: FilesProps, surface: ClientSurface<State>) {
  const { Box, Text } = surface.elements

  if (surface.state === undefined) {
    surface.setState({ tick: 0, ref: { props, cursor: 0, lscroll: 0, dscroll: 0, hit: [], lastFile: '', wide: false, full: false, asked: '' } })
    // the pulse moves only while something is being written; a still tab draws nothing on the clock
    surface.every(TICK_MS, () => {
      const s = surface.state
      if (s && (s.ref.props.now.state === 'work' || s.ref.props.rows.some(r => r.status === 'cur'))) surface.setState({ tick: s.tick + 1, ref: s.ref })
    })
    surface.onPointer(ev => {
      const s = surface.state
      if (!s || ev.type !== 'down') return
      const id = s.ref.hit[ev.y]?.[ev.x]
      if (id === undefined) return
      if (id === '__flow') return surface.post({ tab: 'flow' })
      if (id === '__back') return surface.post({ back: true })
      if (id === '__copy') return surface.post({ copy: true })
      if (id === '__send') return surface.post({ send: true })
      if (id.startsWith('file:')) return surface.post({ open: id.slice(5) })
      if (id.startsWith('edit:')) {
        s.ref.dscroll = 0
        return surface.post({ pick: Number(id.slice(5)) })
      }
      if (id.startsWith('line:')) return surface.post({ line: Number(id.slice(5)) })
    })
    surface.onKey(ev => {
      const s = surface.state
      if (!s) return
      const p = s.ref.props
      if (ev.key === 'f') return surface.post({ tab: 'flow' })
      if (p.has) {
        const split = s.ref.wide && !s.ref.full
        if (!split && (ev.key === 'd' || ev.key === 'left' || ev.key === 'backspace' || ev.key === 'escape' || ev.key === 'return' || ev.key === 'enter')) {
          if (!s.ref.wide) return surface.post({ back: true })
          s.ref.full = false
          return surface.setState({ ...s })
        }
        if (split && (ev.key === 'return' || ev.key === 'enter')) {
          s.ref.full = true
          s.ref.dscroll = 0
          return surface.setState({ ...s })
        }
        if (ev.key === 'c') return surface.post({ copy: true })
        if (ev.key === 'a') return surface.post({ send: true })
        if (ev.key === '[' || ev.key === ']') {
          const n = p.file.edits.length + (p.file.hasGit ? 1 : 0)
          if (n === 0) return
          s.ref.dscroll = 0
          return surface.post({ pick: Math.max(0, Math.min(n - 1, p.file.editIx + (ev.key === '[' ? -1 : 1))) })
        }
        const dir = ev.key === 'up' || ev.key === 'k' ? -1 : ev.key === 'down' || ev.key === 'j' ? 1 : 0
        if (split && dir !== 0) {
          const to = p.rows[p.rows.findIndex(r => r.path === p.file.path) + dir]
          return to ? surface.post({ open: to.path }) : undefined
        }
        const page = Math.max(1, p.height - 16)
        const by = dir !== 0 ? dir : ev.key === 'pageup' ? -page : ev.key === 'pagedown' ? page : 0
        if (by === 0) return
        s.ref.dscroll = Math.max(0, s.ref.dscroll + by)
        return surface.setState({ ...s })
      }
      const last = Math.max(0, p.rows.length - 1)
      if (ev.key === 'up' || ev.key === 'k') s.ref.cursor = Math.max(0, s.ref.cursor - 1)
      else if (ev.key === 'down' || ev.key === 'j') s.ref.cursor = Math.min(last, s.ref.cursor + 1)
      else if (ev.key === 'pageup') s.ref.cursor = Math.max(0, s.ref.cursor - 5)
      else if (ev.key === 'pagedown') s.ref.cursor = Math.min(last, s.ref.cursor + 5)
      else if (ev.key === 'home') s.ref.cursor = 0
      else if (ev.key === 'end' || ev.key === 'G') s.ref.cursor = last
      else if (ev.key === 'return' || ev.key === 'enter' || ev.key === 'right') {
        const row = p.rows[s.ref.cursor]
        return row ? surface.post({ open: row.path }) : undefined
      } else return
      surface.setState({ ...s })
    })
  }
  const state = surface.state
  if (!state) return <Text> </Text>
  const { tick, ref } = state
  ref.props = props
  ref.wide = (surface.columns > 0 ? surface.columns : 100) >= SPLIT_AT
  if (props.file.path !== ref.lastFile) {
    ref.lastFile = props.file.path
    ref.dscroll = 0
  }

  const W = Math.max(50, surface.columns > 0 ? surface.columns : 100)
  const H = Math.max(14, props.height)
  const cv = new Canvas(W, H, C.bg)
  const hit: (string | undefined)[][] = Array.from({ length: H }, () => Array.from({ length: W }, () => undefined))
  const mark = (y: number, x0: number, x1: number, id: string) => {
    for (let x = Math.max(0, x0); x < Math.min(W, x1); x++) hit[y]![x] = id
  }
  const n = props.rows.length
  // files the panel's size limit left out of `rows`: counted and said, never dropped silently
  const more = props.more
  const total = n + more

  // a rounded frame; cells inside keep their background
  const frame = (x0: number, y0: number, w: number, h: number, color: string, bg: string) => {
    cv.put(x0, y0, { ch: '╭', fg: color, bg })
    cv.put(x0 + w - 1, y0, { ch: '╮', fg: color, bg })
    cv.put(x0, y0 + h - 1, { ch: '╰', fg: color, bg })
    cv.put(x0 + w - 1, y0 + h - 1, { ch: '╯', fg: color, bg })
    for (let x = 1; x < w - 1; x++) {
      cv.put(x0 + x, y0, { ch: '─', fg: color, bg })
      cv.put(x0 + x, y0 + h - 1, { ch: '─', fg: color, bg })
    }
    for (let y = 1; y < h - 1; y++) {
      cv.put(x0, y0 + y, { ch: '│', fg: color, bg })
      cv.put(x0 + w - 1, y0 + y, { ch: '│', fg: color, bg })
    }
  }
  const pill = (x: number, y: number, text: string, fg: string, bg: string, bold = false) => {
    const t = ` ${text} `
    cv.fill(x, y, cellsOf(t), bg)
    cv.text(x, y, t, { fg, bg, bold })
    return x + cellsOf(t)
  }
  // ── header ──
  const brandEnd = cv.text(2, 1, '✳', { fg: C.accent, bold: true })
  const titleEnd = cv.text(brandEnd + 1, 1, 'Agent flow', { fg: C.dim, bold: true })
  const segX = titleEnd + 3
  const flowTab = ' Flow '
  const filesTab = ` Files ${total} `
  cv.fill(segX, 1, cellsOf(flowTab) + cellsOf(filesTab), C.panel)
  cv.text(segX, 1, flowTab, { fg: C.dim, bg: C.panel })
  mark(1, segX, segX + cellsOf(flowTab), '__flow')
  const fx = segX + cellsOf(flowTab)
  cv.fill(fx, 1, cellsOf(filesTab), C.cardSel)
  cv.text(fx, 1, ' Files ', { fg: C.fg, bold: true, bg: C.cardSel })
  cv.text(fx + ' Files '.length, 1, `${total} `, { fg: C.accent, bold: true, bg: C.cardSel })
  const pulse = props.now.state === 'work' ? (tick % 2 === 0 ? '●' : '◉') : '●'
  const pulseColor = props.now.state === 'work' ? C.accent : props.now.state === 'err' ? C.err : props.now.state === 'done' ? C.ok : C.faint
  const nowText = fit(`${props.now.icon} ${props.now.text}`, Math.max(10, W - (fx + cellsOf(filesTab)) - 8))
  const nowAt = W - 2 - cellsOf(nowText)
  cv.put(nowAt - 2, 1, { ch: pulse, fg: pulseColor, bold: true })
  cv.text(nowAt, 1, nowText, { fg: C.dim })
  for (let x = 0; x < W; x++) cv.put(x, 3, { ch: '─', fg: C.line })

  // ── the body ──
  const X0 = 2
  const x1 = W - 2
  const footY = H - 2
  const split = ref.wide && props.has && !ref.full
  const fullDiff = props.has && !split
  for (let x = 0; x < W; x++) cv.put(x, footY - 2, { ch: '─', fg: C.line })

  // one global scale for every row's change bar: a tiny change is one cell, never the full width
  const biggest = Math.max(1, ...props.rows.map(r => r.add + r.del))
  const BAR_W = 6
  const COUNT_W = 11
  const drawRow = (y: number, r: FilesProps['rows'][number], on: boolean, lx1: number) => {
    const bg = on ? C.cardSel : C.bg
    cv.fill(X0 - 2, y, lx1 - X0 + 3, bg)
    mark(y, X0 - 2, lx1 + 1, `file:${r.path}`)
    if (on) cv.put(X0 - 2, y, { ch: '▌', fg: C.accent, bg })
    const color = STATUS[r.status]
    const glyph = r.status === 'cur' ? (tick % 2 === 0 ? '●' : '○') : r.status === 'new' ? '+' : r.status === 'del' ? '−' : '~'
    cv.text(X0, y, glyph, { fg: color, bold: true, bg })
    const barX = lx1 + 1 - COUNT_W - 1 - BAR_W
    cv.text(X0 + 2, y, fit(r.name, barX - X0 - 3), { fg: r.touched ? C.fg : C.dim, bold: r.touched, bg })
    if (r.binary) cv.text(barX, y, 'binary', { fg: C.faint, bg })
    else {
      const cells = Math.max(1, Math.round(Math.sqrt((r.add + r.del) / biggest) * BAR_W))
      const green = r.del === 0 ? cells : r.add === 0 ? 0 : Math.max(1, Math.min(cells - 1, Math.round((cells * r.add) / (r.add + r.del))))
      for (let k = 0; k < cells; k++) cv.put(barX + k, y, { ch: '━', fg: k < green ? C.ok : C.err, bg })
      const add = r.add ? `+${r.add}` : '·'
      const del = r.del ? `−${r.del}` : '·'
      cv.text(lx1 - 5 - cellsOf(add), y, add, { fg: r.add ? C.ok : C.faint, bg })
      cv.text(lx1 + 1 - cellsOf(del), y, del, { fg: r.del ? C.err : C.faint, bg })
    }
  }

  // the list: scrolled to keep the selection in view, and it says how many rows it does not show
  const drawList = (lx1: number) => {
    cv.text(X0, 5, total ? `${total} ${noun(total)}` : '', { fg: C.fg, bold: true })
    if (total) {
      const plusEnd = cv.text(X0 + cellsOf(`${total} ${noun(total)}`) + 2, 5, `+${props.totals.add}`, { fg: C.ok, bold: true })
      cv.text(plusEnd + 2, 5, `−${props.totals.del}`, { fg: C.err, bold: true })
    }
    for (let x = X0; x <= lx1; x++) cv.put(x, 6, { ch: '─', fg: C.line })
    const top = 7
    const h = footY - 4 - top
    const outside = props.rows.filter(r => r.group.endsWith('outside git')).map(r => r.name)
    if (outside.length) cv.text(X0, footY - 4, fit(`outside git: ${outside.join(' · ')}`, lx1 - X0 + 1), { fg: C.faint })
    if (props.rows.some(r => !r.touched)) cv.text(X0, footY - 3, 'dim name: only on the branch', { fg: C.faint })
    const sel = ref.wide ? props.rows.findIndex(r => r.path === props.file.path) : ref.cursor
    if (!ref.wide) ref.cursor = Math.min(ref.cursor, Math.max(0, n - 1))
    const room = n + more > h ? h - 1 : h
    if (sel >= 0 && sel < ref.lscroll) ref.lscroll = sel
    if (sel >= ref.lscroll + room) ref.lscroll = sel - room + 1
    ref.lscroll = Math.max(0, Math.min(ref.lscroll, Math.max(0, n - room)))
    props.rows.slice(ref.lscroll, ref.lscroll + room).forEach((r, i) => drawRow(top + i, r, ref.lscroll + i === sel, lx1))
    const hidden = n - Math.min(n, room) + more
    if (hidden > 0) cv.text(X0 + 2, top + room, `+${hidden} more`, { fg: C.note, bold: true })
  }

  // the numbered, tinted diff of the open file inside [dx0, dx1) from row `top`, `rows` tall
  const drawDiff = (f: FilesProps['file'], dx0: number, dx1: number, top: number, rows: number, bg: string) => {
    if (!f.diff) {
      cv.text(dx0 + 1, top + 1, f.isLoading ? 'loading diff…' : f.status === 'del' ? 'file deleted; its content is in git history' : 'no diff to show', { fg: C.dim, bg })
      return
    }
    // '\\' marks git's "\ No newline at end of file" and our own cut notes: no number, not selectable
    type Line = { kind: 'h' | '+' | '-' | ' ' | '\\'; o: number; n: number; text: string }
    const parsed: Line[] = []
    let o = 0
    let nn = 0
    for (const raw of f.diff.split('\n')) {
      const h = /^@@ -(\d+)(?:,\d+)? \+(\d+)(?:,\d+)? @@/.exec(raw)
      if (h) {
        o = Number(h[1])
        nn = Number(h[2])
        parsed.push({ kind: 'h', o, n: nn, text: raw })
        continue
      }
      if (raw[0] === '\\' || raw[0] === '…') {
        parsed.push({ kind: '\\', o, n: nn, text: raw })
        continue
      }
      const t = raw[0] === '+' ? '+' : raw[0] === '-' ? '-' : ' '
      parsed.push({ kind: t, o, n: nn, text: raw.slice(1).replace(/\t/g, '    ') })
      if (t !== '+') o++
      if (t !== '-') nn++
    }
    ref.dscroll = Math.min(ref.dscroll, Math.max(0, parsed.length - rows))
    const gut = 5
    const codeX = dx0 + gut * 2 + 5
    parsed.slice(ref.dscroll, ref.dscroll + rows).forEach((ln, i) => {
      const yy = top + i
      if (ln.kind === 'h') {
        cv.fill(dx0, yy, dx1 - dx0, mix(C.think, bg, 0.9))
        cv.text(dx0 + 2, yy, fit(ln.text, dx1 - dx0 - 4), { fg: C.think, bg: mix(C.think, bg, 0.9) })
        return
      }
      if (ln.kind === '\\') {
        cv.fill(dx0, yy, dx1 - dx0, bg)
        cv.text(codeX, yy, fit(ln.text, dx1 - codeX - 1), { fg: C.faint, bg })
        return
      }
      const lbg = ln.kind === '+' ? C.addBg : ln.kind === '-' ? C.delBg : bg
      const fg = ln.kind === '+' ? C.addFg : ln.kind === '-' ? C.delFg : C.dim
      cv.fill(dx0, yy, dx1 - dx0, lbg)
      const gbg = mix(lbg, '#000000', 0.18)
      cv.fill(dx0, yy, gut * 2 + 3, gbg)
      const oNo = ln.kind === '+' ? '' : String(ln.o)
      const nNo = ln.kind === '-' ? '' : String(ln.n)
      cv.text(dx0 + 1 + gut - cellsOf(oNo), yy, oNo, { fg: ln.kind === '-' ? mix(C.err, gbg, 0.3) : C.faint, bg: gbg })
      cv.text(dx0 + 1 + gut * 2 + 1 - cellsOf(nNo), yy, nNo, { fg: ln.kind === '+' ? mix(C.ok, gbg, 0.3) : C.faint, bg: gbg })
      if (ln.kind !== ' ') cv.text(codeX - 2, yy, ln.kind === '+' ? '+' : '−', { fg: ln.kind === '+' ? C.ok : C.err, bold: true, bg: lbg })
      cv.text(codeX, yy, fit(ln.text, dx1 - codeX - 1), { fg, bg: lbg })
      mark(yy, dx0 - 1, dx1 + 1, `line:${ln.kind === '-' ? ln.o : ln.n}`)
    })
    if (parsed.length > rows) {
      const tag = ` ↑↓ ${ref.dscroll + 1}–${Math.min(parsed.length, ref.dscroll + rows)}/${parsed.length} `
      cv.text(dx1 - cellsOf(tag), top + rows - 1, tag, { fg: C.dim, bg: C.cardSel })
    }
  }

  if (!total) {
    cv.text(X0, 5, 'No files changed in this session yet.', { fg: C.dim })
    cv.text(x1 - 'f flow'.length, footY, 'f flow', { fg: C.faint })
  } else if (!fullDiff) {
    // the list, alone (narrow) or as the left column of the split
    const divX = X0 + Math.floor((W - 2 * X0) * 0.45)
    drawList(split ? divX - 3 : x1)
    if (split) {
      const f = props.file
      for (let y = 5; y < footY - 2; y++) cv.put(divX, y, { ch: '│', fg: C.line })
      const rx = divX + 2
      const color = STATUS[(f.status in STATUS ? f.status : 'mod') as keyof typeof STATUS]
      cv.put(rx, 5, { ch: '▌', fg: color })
      let at = cv.text(rx + 2, 5, fit(f.name, x1 - rx - 22), { fg: C.fg, bold: true })
      const dir = f.where.includes('/') ? f.where.slice(0, f.where.lastIndexOf('/')) : ''
      if (dir) at = cv.text(at + 2, 5, fit(dir, Math.max(0, x1 - at - 14)), { fg: C.dim })
      if (f.add) at = cv.text(at + 2, 5, `+${f.add}`, { fg: C.ok, bold: true })
      if (f.del) at = cv.text(at + 2, 5, `−${f.del}`, { fg: C.err, bold: true })
      // the edit pills sit on the header line only when they fit
      const chips = [...f.edits.map(e => `${e.label}${e.del ? `  −${e.del}` : ''}${e.add ? `  +${e.add}` : ''}`), ...(f.hasGit ? ['full diff'] : [])]
      let cx = at + 2
      chips.forEach((label, i) => {
        if (cx + cellsOf(label) + 3 > x1) return
        const on = i === f.editIx
        const end = pill(cx, 5, label, on ? C.fg : C.dim, on ? C.cardSel : mix(C.card, C.bg, 0.4), on)
        mark(5, cx, end, `edit:${i}`)
        cx = end + 1
      })
      if (f.why) cv.text(rx, 6, fit(`“${f.why}”`, x1 - rx + 1), { fg: C.dim })
      for (let x = rx; x <= x1; x++) cv.put(x, 7, { ch: '─', fg: C.line })
      drawDiff(f, rx, x1 + 1, 8, footY - 2 - 8, C.bg)
    }
    const keys = split ? '↑↓ files · click a line to comment · ⏎ full diff · c copy path' : '↑↓ select · ⏎ open · PgUp/PgDn · f flow'
    if (split && props.flash) cv.text(X0, footY, fit(props.flash, x1 - X0), { fg: C.ok, bold: true })
    else cv.text(split ? X0 : x1 - cellsOf(keys), footY, fit(keys, x1 - X0), { fg: C.faint })
  } else {
    const f = props.file
    // back and actions
    const backEnd = cv.text(X0, 5, '‹ Files', { fg: C.accent, bold: true })
    mark(5, X0 - 1, backEnd + 1, '__back')
    const send = ' Send diff to chat '
    const copy = ' Copy path '
    const sendX = x1 - cellsOf(send)
    const copyX = sendX - 2 - cellsOf(copy)
    cv.fill(copyX, 5, cellsOf(copy), C.cardSel)
    cv.text(copyX, 5, copy, { fg: C.fg, bg: C.cardSel })
    mark(5, copyX, copyX + cellsOf(copy), '__copy')
    cv.fill(sendX, 5, cellsOf(send), C.accent)
    cv.text(sendX, 5, send, { fg: C.ink, bold: true, bg: C.accent })
    mark(5, sendX, sendX + cellsOf(send), '__send')

    // name, place
    const inner = x1 - X0
    const color = STATUS[(f.status in STATUS ? f.status : 'mod') as keyof typeof STATUS]
    cv.put(X0, 7, { ch: '▌', fg: color })
    let nameEnd = cv.text(X0 + 2, 7, fit(f.name, inner - 24), { fg: C.fg, bold: true })
    if (f.add) nameEnd = cv.text(nameEnd + 2, 7, `+${f.add}`, { fg: C.ok, bold: true })
    if (f.del) cv.text(nameEnd + 2, 7, `−${f.del}`, { fg: C.err, bold: true })
    cv.put(X0, 8, { ch: '▌', fg: color })
    cv.text(X0 + 2, 8, fit(f.where, inner - 2), { fg: C.dim })
    let y = 10
    // the reason, in a quiet rounded box
    if (f.why) {
      const lines = wrap(f.why, inner - 6, 2)
      const h = lines.length + 2
      for (let k = 0; k < h; k++) cv.fill(X0, y + k, inner, C.card)
      frame(X0, y, inner, h, mix(C.accent, C.card, 0.5), C.card)
      cv.text(X0 + 2, y, ` WHY${f.whyMeta ? ` · ${f.whyMeta}` : ''} `, { fg: C.accent, bg: C.card })
      lines.forEach((l, i) => cv.text(X0 + 3, y + 1 + i, l, { fg: C.fg, bg: C.card }))
      y += h + 1
    }
    // which edit, as pills
    const chips = [...f.edits.map(e => `${e.label}${e.del ? `  −${e.del}` : ''}${e.add ? `  +${e.add}` : ''}`), ...(f.hasGit ? ['full diff'] : [])]
    if (chips.length) {
      let cx = X0
      chips.forEach((label, i) => {
        if (cx + cellsOf(label) + 3 > x1) return
        const on = i === f.editIx
        const end = pill(cx, y, label, on ? C.fg : C.dim, on ? C.cardSel : mix(C.card, C.bg, 0.4), on)
        mark(y, cx, end, `edit:${i}`)
        cx = end + 1
      })
      y += 2
    }
    // the diff in a rounded box with its own header
    const boxH = footY - 3 - y
    for (let r = 0; r < boxH; r++) cv.fill(X0, y + r, inner, C.drawer)
    frame(X0, y, inner, boxH, C.line, C.drawer)
    cv.text(X0 + 2, y, ` ${f.name}${f.diff ? ` · ${f.edits[f.editIx]?.label ?? 'git'}` : ''} `, { fg: C.dim, bg: C.drawer })
    drawDiff(f, X0 + 1, x1 - 1, y + 1, boxH - 2, C.drawer)
    const keys = `click a line → its number goes to the comment box · [ ] edit · c copy · a send · ${ref.wide ? '⏎ back to the list' : 'd list'}`
    if (props.flash) cv.text(X0, footY, fit(props.flash, inner), { fg: C.ok, bold: true })
    else cv.text(X0, footY, fit(keys, inner), { fg: C.faint })
  }

  // a wide pane with no file open yet opens the first row, once, so the preview is never empty
  const first = props.rows[0]
  if (props.has) ref.asked = ''
  else if (ref.wide && first && ref.asked !== first.path) {
    ref.asked = first.path
    surface.post({ open: first.path })
  }

  ref.hit = hit

  // ── to the surface: runs of one look become one Text ──
  const toRuns = (row: Cell[]) => {
    const runs: { t: string; fg?: string; bg?: string; bold?: boolean }[] = []
    for (const c of row) {
      const blank = c.ch === ' ' || c.ch === ''
      const fg = blank ? undefined : c.fg
      const bg = c.bg === C.bg ? undefined : c.bg
      const bold = !blank && c.bold ? true : undefined
      const prev = runs.at(-1)
      if (prev && prev.bg === bg && (blank || (prev.fg === fg && prev.bold === bold))) prev.t += c.ch
      else if (prev && prev.bg === bg && prev.t.trim() === '') Object.assign(prev, { t: prev.t + c.ch, fg, bold })
      else runs.push({ t: c.ch, fg, bg, bold })
    }
    return runs
  }
  return (
    <Box flexDirection="column" backgroundColor={C.bg}>
      {cv.rows.map((row, ry) => (
        <Text key={`r${ry}`} wrap="truncate-end">
          {toRuns(row).map(r => (
            <Text color={r.fg} backgroundColor={r.bg} weight={r.bold ? 'bold' : undefined}>
              {r.t}
            </Text>
          ))}
        </Text>
      ))}
    </Box>
  )
}
