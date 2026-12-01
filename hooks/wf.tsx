import type { ClientSurface } from 'claude-code'

import { Canvas, cellsOf, fit, fmtTick, fmtTok, mix, niceStep, wrap } from './cells'
import type { Cell } from './cells'
import type { CtxKind, FlowStatus, JarLayer, JarProps, WfRow } from '../types'

// The developer view on one cell canvas: a slim context jar on the left, a
// waterfall on the right (one bar per thought and call, its length the time it
// took, the context it added at the end), a "now" line that moves, sparks that
// fly from a finished call into the jar, and a drawer for the details.

const TICK_MS = 80
const FLIGHT_TICKS = 9

const C = {
  bg: '#141518',
  panel: '#18191D',
  raise: '#1F2126',
  fresh: '#1B1E25',
  line: '#2A2C32',
  wall: '#45474E',
  fg: '#E9E6E1',
  dim: '#8D8A84',
  faint: '#5E5C58',
  accent: '#D97757',
  ok: '#7FB89A',
  err: '#E07A6E',
  think: '#93B4E8',
  drawer: '#1C1D21',
  drawerLine: '#3A3C42',
  ink: '#141518',
}

const KIND: Record<CtxKind, string> = {
  sys: '#8C84C4',
  defs: '#6D8DB5',
  mem: '#B79A62',
  conv: '#C98E70',
  tool: '#6FAEA4',
  agent: '#AE7DB6',
  note: '#CFC07E',
}

type Spark = { id: string; color: string; fx: number; fy: number; t0: number }
type Drop = { x: number; y: number; vy: number; color: string; life: number }
type Ref = {
  props: JarProps
  propsTick: number
  lastNowMs: number
  known: Record<string, true>
  landed: Record<string, number>
  pending: Record<string, number>
  firstSeen: Record<string, number>
  sparks: Spark[]
  drops: Drop[]
  amp: number
  sel: string
  scroll: number
  showNotes: boolean
  dscroll: number
  listSel: number
  hit: (string | undefined)[][]
  rowPos: Record<string, { x: number; y: number }>
  surface: { x: number; y: number }
  primed: boolean
  still: boolean
}
type State = { tick: number; ref: Ref }

// ── the module ─────────────────────────────────────────────────────────────

export default function Waterfall(props: JarProps, surface: ClientSurface<State>) {
  const { Box, Text } = surface.elements

  if (surface.state === undefined) {
    const ref: Ref = {
      props,
      propsTick: 0,
      lastNowMs: props.nowMs,
      known: {},
      landed: {},
      pending: {},
      firstSeen: {},
      sparks: [],
      drops: [],
      amp: 0,
      sel: '',
      scroll: 0,
      showNotes: false,
      dscroll: 0,
      listSel: 0,
      hit: [],
      rowPos: {},
      surface: { x: 0, y: 0 },
      primed: false,
      still: false,
    }
    surface.setState({ tick: 0, ref })
    // a still pane draws nothing on the clock: the engine allows a render one
    // second of wall time, and a Mac that sleeps mid-frame overran it while idle
    surface.every(TICK_MS, () => {
      const s = surface.state
      if (s && !s.ref.still) surface.setState({ tick: s.tick + 1, ref: s.ref })
    })
    surface.onPointer(ev => {
      const s = surface.state
      if (!s || ev.type !== 'down') return
      const id = s.ref.hit[ev.y]?.[ev.x]
      if (id === undefined) return
      if (id === '__list') return surface.post({ nav: 'list' })
      if (id === '__files') return surface.post({ tab: 'files' })
      if (id.startsWith('__open:')) return surface.post({ open: id.slice(7) })
      s.ref.sel = id === '__close' || id === s.ref.sel ? '' : id
      s.ref.dscroll = 0
      surface.post({ sel: s.ref.sel })
      surface.setState({ ...s })
    })
    surface.onKey(ev => {
      const s = surface.state
      if (!s) return
      const page = Math.max(1, s.ref.props.height - 8)
      const isList = s.ref.props.mode === 'list'
      if (ev.key === '[') return surface.post({ nav: 'prev' })
      if (ev.key === ']') return surface.post({ nav: 'next' })
      if (ev.key === 'l') return surface.post({ nav: 'live' })
      if (ev.key === 'f') return surface.post({ tab: 'files' })
      if (ev.key === 'g') return surface.post({ nav: 'list' })
      if (isList && (ev.key === 'return' || ev.key === 'enter')) {
        const entry = s.ref.props.list[s.ref.listSel]
        return entry ? surface.post({ open: entry.key }) : undefined
      }
      if (isList && (ev.key === 'up' || ev.key === 'k' || ev.key === 'down' || ev.key === 'j')) {
        const dir = ev.key === 'up' || ev.key === 'k' ? -1 : 1
        s.ref.listSel = Math.max(0, Math.min(s.ref.props.list.length - 1, s.ref.listSel + dir))
        return surface.setState({ ...s })
      }
      if (s.ref.sel && ['up', 'k', 'down', 'j', 'pageup', 'pagedown'].includes(ev.key)) {
        const by = ev.key === 'pageup' ? -page : ev.key === 'pagedown' ? page : ev.key === 'up' || ev.key === 'k' ? -1 : 1
        s.ref.dscroll = Math.max(0, s.ref.dscroll + by)
        return surface.setState({ ...s })
      }
      if (ev.key === 'x') {
        s.ref.sel = ''
        surface.post({ sel: '' })
      }
      else if (ev.key === 'h') s.ref.showNotes = !s.ref.showNotes
      else if (ev.key === 'up' || ev.key === 'k') s.ref.scroll += 1
      else if (ev.key === 'down' || ev.key === 'j') s.ref.scroll = Math.max(0, s.ref.scroll - 1)
      else if (ev.key === 'pageup') s.ref.scroll += page
      else if (ev.key === 'pagedown') s.ref.scroll = Math.max(0, s.ref.scroll - page)
      else if (ev.key === 'end' || ev.key === 'G') s.ref.scroll = 0
      else return
      surface.setState({ ...s })
    })
  }
  const state = surface.state
  if (!state) return <Text> </Text>
  const { tick, ref } = state
  if (props.nowMs !== ref.lastNowMs) {
    ref.lastNowMs = props.nowMs
    ref.propsTick = tick
  }
  ref.props = props

  const W = Math.max(50, surface.columns > 0 ? surface.columns : 100)
  const H = Math.max(14, props.height)
  const cv = new Canvas(W, H, C.bg)
  const hit: (string | undefined)[][] = Array.from({ length: H }, () => Array.from({ length: W }, () => undefined))
  const nowMs = props.isDone ? props.nowMs : props.nowMs + (tick - ref.propsTick) * TICK_MS
  const span = Math.max(10000, nowMs * 1.12)

  // ── header: what is happening, in one line ──
  const now = props.now
  const pulse = now.state === 'work' ? (tick % 10 < 6 ? '●' : '◉') : '●'
  const pulseColor = now.state === 'work' ? C.accent : now.state === 'err' ? C.err : now.state === 'done' ? C.ok : C.faint
  const brandEnd = cv.text(2, 1, '✳', { fg: C.accent, bold: true })
  const titleEnd = cv.text(brandEnd + 1, 1, 'Agent flow', { fg: C.dim, bold: true })
  cv.put(titleEnd + 3, 1, { ch: pulse, fg: pulseColor, bold: true })
  const viewTag = props.viewTitle ? `◀ ${props.viewTitle}  ·  l back to live` : ''
  // the files tab: its name and count sit at the right edge, a click or f opens it
  const filesTag = `Files ${props.filesCount} ›`
  const filesAt = W - 2 - cellsOf(filesTag)
  cv.text(filesAt, 1, 'Files ', { fg: props.filesCount > 0 ? C.fg : C.dim })
  cv.text(filesAt + 'Files '.length, 1, `${props.filesCount} ›`, { fg: props.filesCount > 0 ? C.accent : C.faint, bold: props.filesCount > 0 })
  for (let x = filesAt - 1; x < W; x++) hit[1]![x] = '__files'
  const viewAt = filesAt - 3 - cellsOf(viewTag)
  cv.text(titleEnd + 5, 1, fit(`${now.icon} ${now.text}`, (viewTag ? viewAt - 2 : filesAt - 3) - titleEnd - 5), { fg: C.fg, bold: true })
  if (viewTag) cv.text(viewAt, 1, viewTag, { fg: C.accent })
  // plan limits on the row under the title: label, 10-cell bar, percent, reset
  let lx = 2
  const limits = props.limits.filter(l => Number.isFinite(l.percent))
  let limShown = 0
  for (const l of limits) {
    const pct = Math.round(Math.min(100, Math.max(0, l.percent)))
    const full = pct > 0 ? Math.max(1, Math.min(10, Math.round(pct / 10))) : 0
    const color = pct >= 85 ? C.err : C.accent
    const tail = ` ${pct}%${l.reset ? ` · ${l.reset}` : ''}`
    // keep room for the "+N" marker unless this is the last window
    if (lx + cellsOf(l.label) + 12 + cellsOf(tail) + (limShown < limits.length - 1 ? 6 : 0) > W - 2) break
    lx = cv.text(lx, 2, `${l.label} `, { fg: C.faint })
    lx = cv.text(lx, 2, '━'.repeat(full), { fg: color })
    lx = cv.text(lx, 2, '━'.repeat(10 - full), { fg: C.drawerLine })
    lx = cv.text(lx, 2, tail, { fg: C.dim }) + 3
    limShown++
  }
  if (limShown < limits.length) cv.text(lx, 2, `+${limits.length - limShown}`, { fg: C.faint })
  for (let x = 0; x < W; x++) cv.put(x, 3, { ch: '─', fg: C.line })

  // ── the slim jar ──
  const JW = W >= 110 ? 22 : 18
  for (let y = 4; y < H; y++) {
    cv.fill(0, y, JW, C.panel)
    cv.put(JW, y, { ch: '│', fg: C.line })
  }
  cv.text(2, 5, 'CONTEXT', { fg: C.faint, bg: C.panel })
  const toCompact = props.compactAt > 0 ? props.compactAt - props.liveTok : -1
  const nearness = props.compactAt > 0 ? props.liveTok / props.compactAt : 0
  const pctColor = nearness >= 0.95 ? C.err : nearness >= 0.85 ? '#E6B85C' : C.fg
  cv.text(2, 6, `${props.pct}%`, { fg: pctColor, bold: true, bg: C.panel })
  cv.text(2, 7, fit(props.used, JW - 3), { fg: C.dim, bg: C.panel })
  cv.text(2, 8, fit(props.compactAt > 0 ? (toCompact > 0 ? `┄ ${fmtTok(toCompact)} to compact` : '┄ at threshold') : props.compactAt < 0 ? 'measuring…' : 'compaction off', JW - 3), { fg: props.compactAt < 0 ? C.faint : nearness >= 0.85 ? C.err : C.faint, bg: C.panel })
  const wallL = 2
  const wallR = JW - 3
  const jarTop = 10
  const jarBottom = H - 8
  const innerX0 = wallL + 1
  const innerW = wallR - wallL - 1
  const nRows = Math.max(4, jarBottom - jarTop)
  const pxH = nRows * 2

  const base = props.layers.filter(l => l.base)
  const quest = props.layers.filter(l => !l.base)
  for (const l of quest) {
    if (ref.known[l.id]) continue
    const from = ref.rowPos[l.id]
    if (ref.primed && !from && tick - (ref.pending[l.id] ??= tick) < 3) continue
    ref.known[l.id] = true
    if (!ref.primed || !from) ref.landed[l.id] = ref.primed ? tick : -100
    else ref.sparks.push({ id: l.id, color: KIND[l.ctx], fx: from.x, fy: from.y, t0: tick })
  }
  const scale = pxH / (props.window || 200000)
  const grow = (l: JarLayer) => {
    const at = ref.landed[l.id]
    return at === undefined ? 0 : Math.min(1, (tick - at) / 5)
  }
  // heights come from the running total, so the liquid's top is always the true fill:
  // a piece smaller than a pixel adds nothing on its own, its tokens carry to the next
  let cum = 0
  let drawn = 0
  const heightOf = (tok: number) => {
    cum += tok
    const top = Math.round(cum * scale)
    const h = top - drawn
    drawn = top
    return h
  }
  const baseH = base.map(l => heightOf(l.tok))
  const questH = quest.map(l => heightOf(l.tok * grow(l)))
  type Px = { color: string; id: string } | undefined
  const px: Px[][] = Array.from({ length: pxH }, () => Array.from({ length: innerW }, () => undefined))
  let y = pxH
  const spans: { l: JarLayer; y0: number; y1: number }[] = []
  ;[...base.map((l, i) => ({ l, h: baseH[i] ?? 2 })), ...quest.map((l, i) => ({ l, h: questH[i] ?? 0 }))].forEach(({ l, h }) => {
    if (h <= 0) return
    const y0 = y - h
    const color = l.base ? mix(KIND[l.ctx], C.panel, 0.45) : KIND[l.ctx]
    for (let py = y0; py < y; py++) {
      const r = px[py]
      if (r) for (let x = 0; x < innerW; x++) r[x] = { color: py === y0 && !l.base ? mix(color, '#FFFFFF', 0.18) : color, id: l.id }
    }
    spans.push({ l, y0, y1: y })
    y = y0
  })
  const surfaceY = y
  ref.amp *= 0.9
  const topSpan = spans.at(-1)
  if (topSpan && ref.amp > 0.5) {
    const color = topSpan.l.base ? mix(KIND[topSpan.l.ctx], C.panel, 0.45) : KIND[topSpan.l.ctx]
    for (let x = 0; x < innerW; x++) {
      const wave = Math.round(Math.sin(tick * 0.45 + x * 0.9) * ref.amp)
      if (wave > 0) for (let k = 1; k <= wave; k++) { const r = px[surfaceY - k]; if (r) r[x] = { color: mix(color, '#FFFFFF', 0.12), id: topSpan.l.id } }
      if (wave < 0) for (let k = 0; k < -wave; k++) { const r = px[surfaceY + k]; if (r) r[x] = undefined }
    }
  }
  ref.drops = ref.drops.filter(d => (d.life -= 1) > 0)
  for (const d of ref.drops) {
    d.y += d.vy
    d.vy += 0.6
    const py = Math.round(d.y)
    const r = px[py]
    if (r && py < surfaceY && d.x >= 0 && d.x < innerW) r[d.x] = { color: d.color, id: '' }
  }
  for (let r = 0; r < nRows; r++) {
    const cy = jarTop + r
    for (let x = 0; x < innerW; x++) {
      const up = px[r * 2]?.[x]
      const lo = px[r * 2 + 1]?.[x]
      const cx = innerX0 + x
      if (!up && !lo) cv.put(cx, cy, { ch: ' ', bg: C.panel })
      else if (up && lo && up.color === lo.color) cv.put(cx, cy, { ch: ' ', bg: up.color })
      else cv.put(cx, cy, { ch: '▀', fg: up ? up.color : C.panel, bg: lo ? lo.color : C.panel })
      const id = lo?.id || up?.id
      if (id) hit[cy]![cx] = id
    }
  }
  if (ref.sel) {
    const sp = spans.find(s => s.l.id === ref.sel)
    if (sp) for (let r = Math.floor(sp.y0 / 2); r * 2 < sp.y1; r++) cv.put(0, jarTop + r, { ch: '▸', fg: '#FFFFFF', bold: true, bg: C.panel })
  }
  if (props.compactAt > 0) {
    const ty = pxH - Math.round(props.compactAt * scale)
    const row = jarTop + Math.max(0, Math.floor(ty / 2))
    for (let x = 0; x < innerW; x++) {
      const c = cv.rows[row]?.[innerX0 + x]
      if (c) cv.rows[row]![innerX0 + x] = { ...c, ch: x % 2 ? ' ' : '┄', fg: C.err, bold: true }
    }
    cv.put(wallR + 1, row, { ch: '◀', fg: C.err, bg: C.panel })
  }
  for (let r = jarTop; r < jarBottom; r++) {
    cv.put(wallL, r, { ch: '│', fg: C.wall, bg: C.panel })
    cv.put(wallR, r, { ch: '│', fg: C.wall, bg: C.panel })
    const c = cv.rows[r]?.[innerX0]
    if (c && r > jarTop) cv.rows[r]![innerX0] = { ...c, bg: mix(c.bg ?? C.panel, '#FFFFFF', 0.07), fg: c.fg ? mix(c.fg, '#FFFFFF', 0.07) : c.fg }
  }
  cv.put(wallL, jarBottom, { ch: '╰', fg: C.wall, bg: C.panel })
  for (let x = wallL + 1; x < wallR; x++) cv.put(x, jarBottom, { ch: '─', fg: C.wall, bg: C.panel })
  cv.put(wallR, jarBottom, { ch: '╯', fg: C.wall, bg: C.panel })
  cv.put(wallL, jarTop - 1, { ch: '╷', fg: C.wall, bg: C.panel })
  cv.put(wallR, jarTop - 1, { ch: '╷', fg: C.wall, bg: C.panel })
  const legend: [CtxKind, string][] = [
    ['tool', 'tools'],
    ['conv', 'chat'],
    ['note', 'notes'],
    ['agent', 'agents'],
  ]
  legend.forEach(([k, name], i) => {
    const ly = H - 5 + i
    cv.put(2, ly, { ch: '■', fg: KIND[k], bg: C.panel })
    cv.text(4, ly, fit(name, JW - 6), { fg: C.dim, bg: C.panel })
  })
  ref.surface = { x: innerX0 + Math.floor(innerW / 2), y: jarTop + Math.max(0, Math.floor((surfaceY - 1) / 2)) }

  // ── the waterfall ──
  const X0 = JW + 3
  const RW = W - X0 - 1
  const nameW = Math.min(38, Math.max(18, Math.floor(RW * 0.36)))
  const sizeW = 8
  const laneX = X0 + nameW + 1
  const laneW = Math.max(10, RW - nameW - sizeW - 2)
  const sizeX = laneX + laneW + 1
  const colOf = (ms: number) => laneX + Math.min(laneW - 1, Math.max(0, Math.floor((ms / span) * laneW)))

  // axis
  cv.text(X0, 5, 'step', { fg: C.faint })
  const step = niceStep(span)
  const tickCols: number[] = []
  for (let ms = 0; ms < span; ms += step) {
    const x = colOf(ms)
    tickCols.push(x)
    cv.put(x, 5, { ch: '┆', fg: C.line })
    cv.text(x + 1, 5, fmtTick(ms), { fg: C.faint })
  }
  cv.text(W - 2 - 'context'.length, 5, 'context', { fg: C.faint })
  for (let x = X0 - 1; x < W; x++) cv.put(x, 6, { ch: '─', fg: C.line })

  // rows
  const footY = H - 2
  const drawerOpen = Boolean(ref.sel && (props.rows.some(r => r.id === ref.sel) || props.layers.some(l => l.id === ref.sel)))
  const layerOnly = drawerOpen && !props.rows.some(r => r.id === ref.sel)
  const drawerH = !drawerOpen ? 0 : layerOnly ? Math.min(H - 6, Math.max(10, Math.floor((H - 8) * 0.7))) : Math.min(14, Math.max(8, Math.floor((H - 6) / 2)))
  const listTop = 8
  const isList = props.mode === 'list'
  const listH = H - listTop - 4 - drawerH
  const hiddenNotes = ref.showNotes ? [] : props.rows.filter(r => r.kind === 'note')
  const rows = isList ? [] : ref.showNotes ? props.rows : props.rows.filter(r => r.kind !== 'note')
  const lines: { r?: WfRow; older?: number }[] = []
  if (props.olderQuests > 0 && !isList && props.mode === 'live') lines.push({ older: props.olderQuests })
  for (const r of rows) lines.push({ r })
  // air between rows while they fit; tighter once the task grows
  const gap = lines.length * 2 <= listH ? 2 : 1
  const cap = Math.max(1, Math.floor(listH / gap))
  const maxScroll = Math.max(0, lines.length - cap)
  ref.scroll = Math.min(ref.scroll, maxScroll)
  const end = lines.length - ref.scroll
  const start = Math.max(0, end - cap)
  const nowX = colOf(nowMs)
  ref.rowPos = {}
  lines.slice(start, end).forEach((ln, i) => {
    const yy = listTop + i * gap
    if (ln.older !== undefined) {
      cv.text(X0, yy, `⋯ ${ln.older} earlier task${ln.older === 1 ? '' : 's'}  ·  g to list, [ to go back`, { fg: C.faint })
      for (let x = X0; x < W; x++) hit[yy]![x] = '__list'
      return
    }
    const r = ln.r
    if (!r) return
    if (ref.firstSeen[r.id] === undefined) ref.firstSeen[r.id] = ref.primed ? tick : -100
    const age = tick - (ref.firstSeen[r.id] ?? -100)
    const isSel = ref.sel === r.id
    const bg = isSel ? C.raise : age < 10 ? C.fresh : undefined
    if (bg) cv.fill(X0 - 1, yy, W - X0 + 1, bg)
    for (let x = X0 - 1; x < W; x++) hit[yy]![x] = r.id
    // name column
    const indent = r.kind === 'sub' ? 3 : 0
    if (r.kind === 'sub') cv.text(X0, yy, '└ ', { fg: KIND.agent, bg })
    const nameColor = r.kind === 'think' ? C.think : r.status === 'err' ? '#F0B3AA' : r.kind === 'note' ? mix(KIND.note, C.bg, 0.2) : C.fg
    const afterIcon = cv.text(X0 + indent, yy, cellsOf(r.icon) < 2 ? `${r.icon} ` : r.icon, { bg })
    const label = r.kind === 'think' && !r.label && r.status === 'run' ? '.'.repeat(1 + (tick % 3)) : r.label
    const nameRoom = nameW - (afterIcon - X0) - 1
    const nameEnd = cv.text(afterIcon + 1, yy, fit(r.name, nameRoom), { fg: nameColor, bold: r.kind !== 'note', bg })
    cv.text(nameEnd + 1, yy, fit(label, X0 + nameW - nameEnd - 2), { fg: r.kind === 'note' ? mix(KIND.note, C.bg, 0.35) : C.dim, bg })
    // lane: the bar, its length the time it took
    const t1 = r.dur < 0 ? nowMs : r.t0 + r.dur
    const a = colOf(r.t0)
    const b = Math.max(a + 1, Math.min(laneX + laneW, colOf(t1) + 1))
    const barColor = r.kind === 'think' ? C.think : r.status === 'err' ? C.err : r.inSub ? mix(KIND.agent, C.bg, 0.25) : KIND[r.ctx]
    if (r.dur === 0 && r.kind !== 'think') cv.put(a, yy, { ch: r.kind === 'note' ? '·' : '◆', fg: barColor, bg })
    else {
      const shimmer = r.dur < 0 ? a + ((tick * 2) % Math.max(1, b - a + 4)) - 2 : -99
      for (let x = a; x < b; x++) cv.put(x, yy, { ch: '━', fg: Math.abs(x - shimmer) <= 1 ? mix(barColor, '#FFFFFF', 0.55) : barColor, bg })
    }
    // context it added
    if (r.tok > 0) {
      const t = `+${fmtTok(r.tok)}`
      cv.text(sizeX + sizeW - cellsOf(t), yy, t, { fg: r.inSub ? C.faint : KIND.note, bg })
    }
    if (r.layerId) ref.rowPos[r.layerId] = { x: sizeX + sizeW - 2, y: yy }
  })
  for (let yy = listTop; yy < listTop + listH; yy++) {
    for (const x of tickCols) {
      const c = cv.rows[yy]?.[x]
      if (c && (c.ch === ' ' || c.ch === '') && !c.bg) cv.rows[yy]![x] = { ...c, ch: '┊', fg: mix(C.line, C.bg, 0.35) }
      else if (c && (c.ch === ' ' || c.ch === '') && c.bg === C.bg) cv.rows[yy]![x] = { ...c, ch: '┊', fg: mix(C.line, C.bg, 0.35) }
    }
  }
  // the now line runs behind the bars
  if (!props.isDone && !isList) {
    for (let yy = listTop; yy < listTop + listH; yy++) {
      const c = cv.rows[yy]?.[nowX]
      if (c && (c.ch === ' ' || c.ch === '')) cv.rows[yy]![nowX] = { ...c, ch: '│', fg: mix(C.accent, C.bg, 0.35) }
    }
    cv.put(nowX, 6, { ch: '▼', fg: C.accent })
  }
  if (isList) {
    for (let x = X0 - 1; x < W; x++) cv.put(x, 5, { ch: ' ', bg: C.bg })
    cv.text(X0, 5, 'TASKS', { fg: C.fg, bold: true })
    cv.text(X0 + 10, 5, '↑↓ select  ·  ⏎ open  ·  click  ·  g close', { fg: C.faint })
    type Item = { hdr: string } | { e: JarProps['list'][number]; i: number }
    const items: Item[] = []
    props.list.forEach((e, i) => {
      const prev = props.list[i - 1]
      if (i === 0 || prev?.here !== e.here) items.push({ hdr: e.here ? 'THIS SESSION' : 'EARLIER SESSIONS' })
      items.push({ e, i })
    })
    if (props.list.length === 0) cv.text(X0, listTop, 'No saved tasks yet; finished tasks collect here.', { fg: C.dim })
    ref.listSel = Math.min(ref.listSel, Math.max(0, props.list.length - 1))
    const capL = Math.max(1, Math.floor(listH / 2))
    const selAt = items.findIndex(it => 'e' in it && it.i === ref.listSel)
    const from = Math.max(0, Math.min(items.length - capL, selAt - Math.floor(capL / 2)))
    items.slice(from, from + capL).forEach((it, k) => {
      const yy = listTop + k * 2
      if ('hdr' in it) {
        cv.text(X0, yy, it.hdr, { fg: C.faint, bold: true })
        return
      }
      const e = it.e
      const isSel = it.i === ref.listSel
      const bg = isSel ? C.raise : undefined
      if (bg) cv.fill(X0 - 1, yy, W - X0 + 1, bg)
      for (let x = X0 - 1; x < W; x++) hit[yy]![x] = `__open:${e.key}`
      const mark = e.active ? { ch: tick % 10 < 6 ? '●' : '◉', fg: C.accent } : e.ok ? { ch: '✓', fg: C.ok } : { ch: '✗', fg: C.err }
      cv.put(X0, yy, { ...mark, bold: true, bg })
      const right = `${e.when}   ${e.stats}`
      const rightAt = W - 2 - cellsOf(right)
      cv.text(X0 + 2, yy, fit(e.title, rightAt - X0 - 4), { fg: isSel ? C.fg : '#D9D5CF', bold: isSel, bg })
      cv.text(rightAt, yy, e.when, { fg: C.dim, bg })
      cv.text(rightAt + cellsOf(e.when) + 3, yy, e.stats, { fg: C.faint, bg })
    })
  }
  if (ref.scroll > 0) cv.text(W - 24, listTop + listH - 1, ` ↓ ${ref.scroll} lines · End `, { fg: C.ink, bg: KIND.note })

  // footer
  for (let x = X0 - 1; x < W; x++) cv.put(x, footY - 2, { ch: '─', fg: C.line })
  const roomForKeys = W - X0 - 4 - cellsOf(props.foot)
  const keyOptions = [`${hiddenNotes.length ? `📎 ${hiddenNotes.length} hidden · ` : ''}f files · h notes · g tasks · [ ] browse · ↑↓ scroll`, `${hiddenNotes.length ? `📎 ${hiddenNotes.length} hidden · ` : ''}f files · h notes · g tasks · [ ] browse`, `${hiddenNotes.length ? `📎 ${hiddenNotes.length} · ` : ''}f · h · g · [ ] · ↑↓`, 'f · g · [ ]', '']
  const keys = keyOptions.find(k => cellsOf(k) <= roomForKeys) ?? ''
  const keysAt = W - 2 - cellsOf(keys)
  cv.text(X0, footY, fit(props.foot, keysAt - X0 - 2), { fg: C.dim })
  if (keys) cv.text(keysAt, footY, keys, { fg: C.faint })

  // ── the drawer ──
  if (drawerH > 0) {
    const row = rows.find(r => r.id === ref.sel)
    const layer = props.layers.find(l => l.id === ref.sel)
    const y0 = footY - 3 - drawerH
    const x0 = X0 - 1
    const dw = W - x0 - 1
    for (let r = 0; r < drawerH; r++) cv.fill(x0, y0 + r, dw, C.drawer)
    cv.put(x0, y0, { ch: '╭', fg: C.drawerLine, bg: C.drawer })
    cv.put(x0 + dw - 1, y0, { ch: '╮', fg: C.drawerLine, bg: C.drawer })
    for (let x = 1; x < dw - 1; x++) cv.put(x0 + x, y0, { ch: '─', fg: C.drawerLine, bg: C.drawer })
    for (let r = 1; r < drawerH; r++) {
      cv.put(x0, y0 + r, { ch: '│', fg: C.drawerLine, bg: C.drawer })
      cv.put(x0 + dw - 1, y0 + r, { ch: '│', fg: C.drawerLine, bg: C.drawer })
      for (let x = 0; x < dw; x++) hit[y0 + r]![x0 + x] = ref.sel
    }
    cv.text(x0 + dw - 4, y0, ' ✕ ', { fg: C.fg, bg: C.drawer, bold: true })
    for (let x = dw - 4; x < dw - 1; x++) hit[y0]![x0 + x] = '__close'
    const inner = dw - 4
    const tok = row?.tok ?? layer?.tok ?? 0
    const share = (tok / (props.window || 200000)) * 100
    const where = row?.inSub ? "in the subagent's own context · not added to yours" : layer?.base ? 'in context since the session began' : 'in your context'
    const title = row ? `${row.icon} ${row.name}  ${row.label}` : (layer?.label ?? '')
    const facts = [row?.ms ? `took ${row.ms}` : '', tok ? `+${fmtTok(tok)} tokens` : '', tok ? (share < 0.01 ? 'under 0.01% of the window' : `${share.toFixed(share >= 1 ? 1 : 2)}% of the window`) : '', where].filter(Boolean).join('  ·  ')
    cv.text(x0 + 2, y0 + 1, fit(title, inner - 4), { fg: C.fg, bg: C.drawer, bold: true })
    cv.text(x0 + 2, y0 + 2, fit(facts, inner), { fg: C.dim, bg: C.drawer })
    // the drawer's texts come with the next props once the hooks module hears which row is open
    const waiting = Boolean(row && props.ioFor !== row.id && !props.isArchived)
    const sent = row ? (waiting ? 'loading…' : row.input || '—') : ''
    const got = waiting ? 'loading…' : row ? row.output || (props.isArchived ? '(archived tasks keep no content; only steps and durations remain)' : row.status === 'run' ? 'not back yet…' : '(empty)') : ''
    const half = Math.floor(inner / 2) - 1
    const ioRows = drawerH - 6
    if (row) {
      cv.text(x0 + 2, y0 + 4, 'SENT', { fg: C.faint, bg: C.drawer, bold: true })
      cv.text(x0 + 4 + half, y0 + 4, 'ADDED TO CONTEXT', { fg: KIND[row.ctx], bg: C.drawer, bold: true })
      const left = wrap(sent, half - 2, 400)
      const rightLines = wrap(got, half - 2, 400)
      const total = Math.max(left.length, rightLines.length)
      ref.dscroll = Math.min(ref.dscroll, Math.max(0, total - ioRows))
      left.slice(ref.dscroll, ref.dscroll + ioRows).forEach((t, i) => cv.text(x0 + 2, y0 + 5 + i, t, { fg: '#CFCBC4', bg: C.drawer }))
      rightLines.slice(ref.dscroll, ref.dscroll + ioRows).forEach((t, i) => cv.text(x0 + 4 + half, y0 + 5 + i, t, { fg: '#CFCBC4', bg: C.drawer }))
      if (total > ioRows) cv.text(x0 + dw - 22, y0 + drawerH - 1, ` ↑↓ ${ref.dscroll + 1}–${Math.min(total, ref.dscroll + ioRows)}/${total} `, { fg: C.dim, bg: C.drawer })
      for (let r = 4; r < drawerH - 1; r++) cv.put(x0 + 3 + half, y0 + r, { ch: '┊', fg: C.drawerLine, bg: C.drawer })
    } else if (layer) {
      // a standing part of the window has no call behind it: say what it is
      cv.text(x0 + 2, y0 + 4, 'WHAT IT IS', { fg: KIND[layer.ctx], bg: C.drawer, bold: true })
      const about = wrap(layer.info, inner - 2, 600)
      ref.dscroll = Math.min(ref.dscroll, Math.max(0, about.length - ioRows))
      about.slice(ref.dscroll, ref.dscroll + ioRows).forEach((t, i) => cv.text(x0 + 2, y0 + 5 + i, t, { fg: i === 0 && ref.dscroll === 0 ? C.fg : '#CFCBC4', bg: C.drawer }))
      if (about.length > ioRows) cv.text(x0 + dw - 22, y0 + drawerH - 1, ` ↑↓ ${ref.dscroll + 1}–${Math.min(about.length, ref.dscroll + ioRows)}/${about.length} `, { fg: C.dim, bg: C.drawer })
    }
  }

  // ── sparks: a finished result flies into the jar ──
  ref.sparks = ref.sparks.filter(sp => {
    const t = (tick - sp.t0) / FLIGHT_TICKS
    if (t >= 1) {
      ref.landed[sp.id] = tick
      ref.amp = 2.4
      for (let k = 0; k < 5; k++) ref.drops.push({ x: Math.floor(innerW / 2) + k - 2, y: surfaceY - 1, vy: -1.6 - (k % 3) * 0.6, color: sp.color, life: 6 })
      return false
    }
    const tx = ref.surface.x
    const ty = ref.surface.y
    const cx = (sp.fx + tx) / 2
    const cy = Math.min(sp.fy, ty) - 6
    const at = (u: number) => {
      const v = Math.max(0, u)
      const q = 1 - v
      return { x: Math.round(q * q * sp.fx + 2 * q * v * cx + v * v * tx), y: Math.round(q * q * sp.fy + 2 * q * v * cy + v * v * ty) }
    }
    for (const [u, ch] of [
      [t - 0.2, '·'],
      [t - 0.1, '•'],
      [t, '●'],
    ] as [number, string][]) {
      const p = at(u)
      if (p.y >= 4 && p.y < H && !(drawerH > 0 && p.x >= X0 - 1 && p.y >= footY - 3 - drawerH && p.y < footY - 2)) cv.put(p.x, p.y, { ch, fg: sp.color, bold: ch === '●' })
    }
    return true
  })

  ref.hit = hit
  ref.primed = true
  const settling = Object.values(ref.firstSeen).some(t => tick - t < 10) || Object.values(ref.landed).some(t => tick - t < 6)
  ref.still =
    (props.isDone || now.state === 'idle') &&
    !settling &&
    ref.sparks.length === 0 &&
    ref.drops.length === 0 &&
    ref.amp <= 0.5 &&
    !(isList && props.list.some(e => e.active))

  // ── to the surface: runs of one look become one Text ──
  const toRuns = (row: Cell[], level: number) => {
    const runs: { t: string; fg?: string; bg?: string; bold?: boolean }[] = []
    for (const raw of row) {
      const c = level >= 2 && raw.ch === '▀' ? { ch: ' ', bg: raw.bg } : raw
      const blank = c.ch === ' ' || c.ch === ''
      const fg = blank ? undefined : level >= 2 && c.fg === C.faint ? C.dim : c.fg
      const bg = c.bg === C.bg ? undefined : c.bg
      const bold = !blank && level < 1 && c.bold ? true : undefined
      const prev = runs.at(-1)
      if (prev && prev.bg === bg && (blank || (prev.fg === fg && prev.bold === bold))) prev.t += c.ch
      else if (prev && prev.bg === bg && prev.t.trim() === '') Object.assign(prev, { t: prev.t + c.ch, fg, bold })
      else runs.push({ t: c.ch, fg, bg, bold })
    }
    return runs
  }
  const size = (rr: ReturnType<typeof toRuns>[]) => JSON.stringify(rr).length + rr.reduce((n, runs) => n + runs.length * 48 + 40, 0)
  let rowsRuns = cv.rows.map(r => toRuns(r, 0))
  for (let level = 1; level <= 2 && size(rowsRuns) > 80000; level++) rowsRuns = cv.rows.map(r => toRuns(r, level))
  // still too big: blank the oldest waterfall rows (right of the jar) instead of deleting
  // rows, so the header, jar, footer and drawer keep their places
  for (let y = listTop; y < H && size(rowsRuns) > 90000; y++) {
    rowsRuns[y] = toRuns(cv.rows[y]!.map((c, x) => (x >= X0 - 1 ? { ch: ' ', bg: C.bg } : c)), 2)
  }
  return (
    <Box flexDirection="column" backgroundColor={C.bg}>
      {rowsRuns.map((runs, ry) => (
        <Text key={`r${ry}`} wrap="truncate-end">
          {runs.map((r, ci) => (
            <Text key={`c${ci}`} color={r.fg} backgroundColor={r.bg} weight={r.bold ? 'bold' : undefined}>
              {r.t}
            </Text>
          ))}
        </Text>
      ))}
    </Box>
  )
}

export type { FlowStatus }
