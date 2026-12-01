import { fmtTick, fmtTok, niceStep } from './cells'
import type { CtxKind, JarLayer, JarProps, WfRow } from '../types'

// The desktop pane as one interactive SVG: the slim jar on the left, the
// waterfall on the right. The frame runs no script, so motion is CSS and SMIL
// (running bars and the now line keep moving between redraws), and the
// details card rises on :hover of a row or a jar layer.

const W = 760

const C = {
  bg: '#141518',
  panel: '#18191D',
  raise: '#1F2126',
  line: '#2A2C32',
  fg: '#E9E6E1',
  dim: '#8D8A84',
  faint: '#5E5C58',
  accent: '#D97757',
  ok: '#7FB89A',
  err: '#E07A6E',
  think: '#93B4E8',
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

const SANS = `-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Segoe UI', system-ui, sans-serif`
const MONO = `'SF Mono', 'JetBrains Mono', Menlo, Consolas, monospace`

// control characters (ANSI ESC, NUL...) and lone surrogates are not valid XML: tool output must never break the SVG
const BAD_XML = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f-\u009f\ufffe\uffff]|[\ud800-\udbff](?![\udc00-\udfff])|(?<![\ud800-\udbff])[\udc00-\udfff]/g
const esc = (s: string) => s.replace(BAD_XML, '').replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/>/g, '&gt;').replace(/"/g, '&quot;')
const cls = (id: string) => `k${id.replace(/[^a-zA-Z0-9]/g, '')}`
const cut = (s: string, px: number, perChar: number) => {
  const max = Math.max(1, Math.floor(px / perChar))
  const c = [...s]
  return c.length <= max ? s : `${c.slice(0, max - 1).join('')}…`
}
const wrap = (s: string, px: number, perChar: number, maxLines: number) => {
  const per = Math.max(8, Math.floor(px / perChar))
  const out: string[] = []
  for (const para of s.split('\n')) {
    let rest = para
    if (!rest) out.push('')
    while (rest && out.length < maxLines) {
      if ([...rest].length <= per) {
        out.push(rest)
        break
      }
      const slice = [...rest].slice(0, per).join('')
      const sp = slice.lastIndexOf(' ')
      const take = sp > per * 0.6 ? sp : slice.length
      out.push(rest.slice(0, take))
      rest = rest.slice(take).trimStart()
    }
    if (out.length >= maxLines) break
  }
  return out
}

export type Seen = { rows: Set<string>; layers: Set<string>; isPrimed: boolean }

export function renderDesktop(props: JarProps, seen: Seen, heightPx: number): string {
  const H = Math.max(560, Math.min(1400, heightPx))
  const wasPrimed = seen.isPrimed
  const rowsBefore = new Set(seen.rows)
  const span = Math.max(10000, props.nowMs * 1.12)

  // ── waterfall geometry ──
  const X0 = 166
  const nameW = 236
  const laneX = X0 + nameW
  const sizeW = 56
  const laneW = W - laneX - sizeW - 14
  const sizeX = W - 14
  const xOf = (ms: number) => laneX + Math.min(laneW, Math.max(0, (ms / span) * laneW))
  const pxPerMs = laneW / span
  const top = 98
  const rowH = 36
  const foot = H - 30
  const room = Math.floor((foot - 8 - top) / rowH)
  // reminders stay out of the way; the footer counts them
  const notes = props.rows.filter(r => r.kind === 'note')
  const lines: (WfRow | { older: number })[] = [...(props.olderQuests > 0 ? [{ older: props.olderQuests }] : []), ...props.rows.filter(r => r.kind !== 'note')]
  const shown = lines.slice(Math.max(0, lines.length - room))

  const rowSvg: string[] = []
  const rowAt: Record<string, { x: number; y: number }> = {}
  shown.forEach((ln, i) => {
    const y = top + i * rowH
    if ('older' in ln) {
      rowSvg.push(`<text x="${X0}" y="${y + 18}" font-family="${SANS}" font-size="12" fill="${C.faint}">⋯ ${ln.older} earlier task${ln.older === 1 ? '' : 's'} in the conversation</text>`)
      return
    }
    const r = ln
    const isNew = wasPrimed && !rowsBefore.has(r.id)
    const sub = r.kind === 'sub' ? 18 : 0
    const nameColor = r.kind === 'think' ? C.think : r.status === 'err' ? '#F0B3AA' : r.kind === 'note' ? '#A69E78' : C.fg
    const label = r.kind === 'think' && !r.label && r.status === 'run' ? '…' : r.label
    const a = xOf(r.t0)
    const t1 = r.dur < 0 ? props.nowMs : r.t0 + r.dur
    const w = Math.max(3, xOf(t1) - a)
    const color = r.kind === 'think' ? C.think : r.status === 'err' ? C.err : r.inSub ? '#7E6584' : KIND[r.ctx]
    const isRun = r.dur < 0 && !props.isDone
    const bar =
      r.dur === 0 && r.kind !== 'think'
        ? `<rect x="${a - 1.5}" y="13" width="3" height="10" rx="1.5" fill="${color}"/>`
        : `<rect x="${a}" y="13" width="${w}" height="10" rx="3" fill="${color}"${isRun ? ' class="runbar"' : ''}>${isRun ? `<animate attributeName="width" from="${w}" to="${w + pxPerMs * 60000}" dur="60s" fill="freeze"/>` : ''}</rect>`
    rowSvg.push(`<g transform="translate(0 ${y})"><g class="${cls(r.id)}${isNew ? ' new' : ''}">
      <rect class="hl" x="${X0 - 8}" y="2" width="${W - X0 + 2}" height="${rowH - 4}" rx="8" fill="${C.raise}"/>
      ${sub ? `<text x="${X0}" y="22" font-family="${MONO}" font-size="12" fill="${KIND.agent}">└</text>` : ''}
      <text x="${X0 + sub}" y="22" font-size="13">${esc(r.icon)}</text>
      <text x="${X0 + sub + 22}" y="22" font-family="${MONO}" font-size="12" font-weight="600" fill="${nameColor}">${esc(cut(r.name, 120, 7.4))}<tspan dx="7" font-weight="400" fill="${r.kind === 'note' ? '#8F8763' : C.dim}">${esc(cut(label, nameW - sub - 34 - [...r.name].length * 7.4, 7.2))}</tspan></text>
      ${bar}
      ${r.tok > 0 ? `<text x="${sizeX}" y="22" font-family="${MONO}" font-size="11.5" fill="${r.inSub ? C.faint : KIND.note}" text-anchor="end">+${fmtTok(r.tok)}</text>` : ''}
    </g></g>`)
    if (r.layerId) rowAt[r.layerId] = { x: sizeX - 20, y: y + 18 }
    seen.rows.add(r.id)
  })

  // ── the jar ──
  const jx0 = 30
  const jx1 = 132
  const jTop = 142
  const jBottom = H - 50
  const jH = jBottom - jTop
  const base = props.layers.filter(l => l.base)
  const quest = props.layers.filter(l => !l.base)
  // a true-to-scale jar: its height is the whole window
  const scale = jH / (props.window || 200000)
  const baseH = base.map(l => l.tok * scale)
  const questH = quest.map(l => l.tok * scale)
  let ly = jBottom
  let surfaceY = jBottom
  let topColor = KIND.conv
  const layerSvg: string[] = []
  const flights: string[] = []
  const cssLinks: string[] = []
  const stack = [...base.map((l, i) => ({ l, h: baseH[i] ?? 6 })), ...quest.map((l, i) => ({ l, h: questH[i] ?? 6 }))]
  stack.forEach(({ l, h }, i) => {
    const y0 = ly - h
    const isNew = wasPrimed && !l.base && !seen.layers.has(l.id)
    if (!l.base) seen.layers.add(l.id)
    const color = KIND[l.ctx]
    const grow = isNew ? `<animate attributeName="height" from="0" to="${h}" begin="0.7s" dur="0.45s" fill="freeze"/><animate attributeName="y" from="${ly}" to="${y0}" begin="0.7s" dur="0.45s" fill="freeze"/>` : ''
    layerSvg.push(`<g class="${cls(l.id)} layer"><rect x="${jx0}" y="${isNew ? ly : y0}" width="${jx1 - jx0}" height="${isNew ? 0 : h}" fill="${color}" fill-opacity="${l.base ? 0.5 : 0.95}">${grow}</rect>${l.base ? '' : `<rect x="${jx0}" y="${y0}" width="${jx1 - jx0}" height="1" fill="#fff" fill-opacity=".18"/>`}<rect class="hl" x="${jx0 + 1}" y="${y0 + 1}" width="${jx1 - jx0 - 2}" height="${Math.max(1, h - 2)}" fill="none" stroke="#fff" stroke-width="2"/></g>`)
    if (i === base.length - 1 && quest.length > 0) {
      const zig = Array.from({ length: 18 }, (_, k) => `${jx0 + k * 6},${y0 + (k % 2 ? -2 : 2)}`).join(' ')
      layerSvg.push(`<polyline points="${zig}" fill="none" stroke="${C.bg}" stroke-width="2"/>`)
    }
    if (isNew) {
      const src = rowAt[l.id]
      if (src) {
        const tx = (jx0 + jx1) / 2
        const ty = y0 - 4
        const path = `M ${src.x} ${src.y} Q ${(src.x + tx) / 2} ${Math.min(src.y, ty) - 110} ${tx} ${ty}`
        for (let k = 0; k < 4; k++) {
          flights.push(`<circle r="${4.5 - k}" fill="${color}" fill-opacity="${1 - k * 0.22}" ${k === 0 ? 'filter="url(#glow)"' : ''} opacity="0"><animateMotion path="${path}" begin="${k * 0.04}s" dur="0.7s" fill="freeze"/><animate attributeName="opacity" values="1;1;0" keyTimes="0;.9;1" begin="${k * 0.04}s" dur="0.72s" fill="freeze"/></circle>`)
        }
        for (let k = 0; k < 7; k++) {
          const dx = (k - 3) * 6
          flights.push(`<circle r="1.6" fill="${color}" opacity="0"><animateMotion path="M ${tx} ${ty} q ${dx / 2} ${-14 - (k % 3) * 6} ${dx} 6" begin="0.7s" dur="0.6s" fill="freeze"/><animate attributeName="opacity" values="1;0" begin="0.7s" dur="0.6s" fill="freeze"/></circle>`)
        }
      }
    }
    ly = y0
    surfaceY = y0
    topColor = color
  })
  const wave = (a: number, ph: number) => {
    const pts = Array.from({ length: 11 }, (_, k) => `${jx0 + k * 10.2},${surfaceY - a + Math.sin(ph + k * 0.9) * a}`)
    return `M ${jx0} ${surfaceY + 1.5} L ${pts.join(' L ')} L ${jx1} ${surfaceY + 1.5} Z`
  }
  const surface = quest.length ? `<path d="${wave(1.2, 0)}" fill="${topColor}" fill-opacity=".95"><animate attributeName="d" values="${wave(1.2, 0)};${wave(1.2, 1.6)};${wave(1.2, 3.2)};${wave(1.2, 0)}" dur="3.2s" repeatCount="indefinite"/></path>` : ''
  const questBottom = jBottom - baseH.reduce((a, b) => a + b, 0)
  const bubbles =
    questBottom - surfaceY > 20
      ? Array.from({ length: 5 }, (_, k) => `<circle cx="${jx0 + 12 + ((k * 23) % (jx1 - jx0 - 24))}" cy="${questBottom - 4}" r="${1 + (k % 3) * 0.5}" fill="#fff" fill-opacity=".22"><animate attributeName="cy" from="${questBottom - 4}" to="${surfaceY + 6}" dur="${3 + (k % 4)}s" begin="${k * 0.7}s" repeatCount="indefinite"/></circle>`).join('')
      : ''

  // ── details: one hidden card per visible thing, raised by :hover ──
  const details: string[] = []
  const drawerY = H - 196
  const card = (id: string, title: string, facts: string, sent: string, got: string, accent: string, isAbout = false) => {
    const k = cls(id)
    const colW = (W - X0 - 30) / 2
    const left = wrap(sent || '—', colW - 16, 6.6, 6)
    const right = wrap(got || '(empty)', colW - 16, 6.6, 6)
    if (isAbout) {
      // a standing part of the window has no call behind it: say what it is
      const about = wrap(got, W - X0 - 40, 6.6, 6)
      cssLinks.push(`svg:has(.${k}:hover) .${k} .hl{opacity:1}`, `svg:has(.${k}:hover) .d-${k}{opacity:1;transform:none}`)
      details.push(`<g class="d d-${k}">
      <rect x="${X0 - 8}" y="${drawerY}" width="${W - X0 - 2}" height="156" rx="12" fill="#1C1D21" fill-opacity=".97" stroke="#34363C"/>
      <text x="${X0 + 8}" y="${drawerY + 24}" font-family="${SANS}" font-size="13.5" font-weight="600" fill="${C.fg}">${esc(title)}</text>
      <text x="${X0 + 8}" y="${drawerY + 43}" font-family="${MONO}" font-size="11" fill="${C.dim}">${esc(cut(facts, W - X0 - 40, 6.8))}</text>
      <text x="${X0 + 8}" y="${drawerY + 69}" font-family="${SANS}" font-size="9.5" font-weight="700" letter-spacing=".08em" fill="${accent}">WHAT IT IS</text>
      ${about.map((l, i) => `<text x="${X0 + 8}" y="${drawerY + 87 + i * 15}" font-family="${SANS}" font-size="12" fill="#CFCBC4">${esc(l)}</text>`).join('')}
    </g>`)
      return
    }
    cssLinks.push(`svg:has(.${k}:hover) .${k} .hl{opacity:1}`, `svg:has(.${k}:hover) .d-${k}{opacity:1;transform:none}`)
    details.push(`<g class="d d-${k}">
      <rect x="${X0 - 8}" y="${drawerY}" width="${W - X0 - 2}" height="156" rx="12" fill="#1C1D21" fill-opacity=".97" stroke="#34363C"/>
      <text x="${X0 + 8}" y="${drawerY + 24}" font-family="${SANS}" font-size="13.5" font-weight="600" fill="${C.fg}">${esc(cut(title, W - X0 - 40, 7.4))}</text>
      <text x="${X0 + 8}" y="${drawerY + 43}" font-family="${MONO}" font-size="11" fill="${C.dim}">${esc(cut(facts, W - X0 - 40, 6.8))}</text>
      <rect x="${X0 + 4}" y="${drawerY + 54}" width="${colW}" height="92" rx="8" fill="#121316"/>
      <rect x="${X0 + 12 + colW}" y="${drawerY + 54}" width="${colW}" height="92" rx="8" fill="#121316"/>
      <rect x="${X0 + 12 + colW}" y="${drawerY + 54}" width="2" height="92" fill="${accent}"/>
      <text x="${X0 + 12}" y="${drawerY + 69}" font-family="${SANS}" font-size="9.5" font-weight="700" letter-spacing=".08em" fill="${C.faint}">SENT</text>
      <text x="${X0 + 22 + colW}" y="${drawerY + 69}" font-family="${SANS}" font-size="9.5" font-weight="700" letter-spacing=".08em" fill="${C.faint}">ADDED TO CONTEXT</text>
      ${left.map((l, i) => `<text x="${X0 + 12}" y="${drawerY + 85 + i * 14}" font-family="${MONO}" font-size="11" fill="#CFCBC4">${esc(l)}</text>`).join('')}
      ${right.map((l, i) => `<text x="${X0 + 22 + colW}" y="${drawerY + 85 + i * 14}" font-family="${MONO}" font-size="11" fill="#CFCBC4">${esc(l)}</text>`).join('')}
    </g>`)
  }
  const share = (tok: number) => {
    const s = (tok / (props.window || 200000)) * 100
    return s < 0.01 ? 'under 0.01% of the window' : `${s.toFixed(s >= 1 ? 1 : 2)}% of the window`
  }
  const rowsShown: WfRow[] = shown.filter((ln): ln is WfRow => !('older' in ln))
  for (const ln of rowsShown) {
    const where = ln.inSub ? "in the subagent's own context · not added to yours" : "in your context"
    card(ln.id, `${ln.icon}  ${ln.name}  ${ln.label}`, [ln.ms && `took ${ln.ms}`, ln.tok ? `+${fmtTok(ln.tok)} tokens` : '', ln.tok ? share(ln.tok) : '', where].filter(Boolean).join('  ·  '), ln.input, ln.output, ln.kind === 'think' ? C.think : KIND[ln.ctx])
  }
  const layersAll: JarLayer[] = [...base, ...quest]
  for (const l of layersAll) {
    if (!rowsShown.some(s => s.id === l.id)) card(l.id, l.label, `${fmtTok(l.tok)} tokens  ·  ${share(l.tok)}  ·  ${l.base ? 'in context since the session began' : 'in your context'}`, '', l.info, KIND[l.ctx], true)
  }

  // ── header, axis, now line, footer ──
  const now = props.now
  const dot = now.state === 'work' ? C.accent : now.state === 'err' ? C.err : now.state === 'done' ? C.ok : C.faint
  const step = niceStep(span)
  const tickList: number[] = []
  for (let ms = 0; ms < span; ms += step) tickList.push(ms)
  const ticks = tickList.map(ms => {
    const x = xOf(ms)
    return `<line x1="${x}" y1="68" x2="${x}" y2="${foot - 8}" stroke="${C.line}" stroke-opacity=".5" stroke-dasharray="2 4"/><text x="${x + 4}" y="78" font-family="${MONO}" font-size="10.5" fill="${C.faint}">${fmtTick(ms)}</text>`
  }).join('')
  const nowX = xOf(props.nowMs)
  const nowLine = props.isDone ? '' : `<g><line x1="${nowX}" y1="84" x2="${nowX}" y2="${foot - 8}" stroke="${C.accent}" stroke-opacity=".7" stroke-width="1.5"/><path d="M ${nowX - 4} 84 L ${nowX + 4} 84 L ${nowX} 90 Z" fill="${C.accent}"/><animateTransform attributeName="transform" type="translate" from="0 0" to="${pxPerMs * 60000} 0" dur="60s" fill="freeze"/></g>`

  // plan limits sit in the header strip (the separator at y=48 stays put): each window
  // takes the width its text needs; when they do not fit one row the reset text, then the
  // bar, shrink, and any window still left out is counted as +N
  const lims = props.limits.filter(l => Number.isFinite(l.percent)).map(l => ({ ...l, pct: Math.round(Math.min(100, Math.max(0, l.percent))) }))
  const LIM_GAP = 18
  const LIM_ROOM = W - 36
  const limWidth = (l: (typeof lims)[number], barW: number, withReset: boolean) =>
    l.label.length * 6.4 + 8 + barW + 8 + `${l.pct}%${withReset && l.reset ? ` · ${l.reset}` : ''}`.length * 6.3 + LIM_GAP
  const limLevel = [{ barW: 90, withReset: true }, { barW: 90, withReset: false }, { barW: 48, withReset: false }].find(
    lv => lims.reduce((n, l) => n + limWidth(l, lv.barW, lv.withReset), 0) - LIM_GAP <= LIM_ROOM,
  )
  const lv = limLevel ?? { barW: 48, withReset: false }
  let limX = 18
  let limShown = 0
  const limSvg: string[] = []
  for (const l of lims) {
    const wItem = limWidth(l, lv.barW, lv.withReset)
    if (limX + wItem - LIM_GAP + (limShown < lims.length - 1 ? 34 : 0) > 18 + LIM_ROOM) break
    const bx = limX + l.label.length * 6.4 + 8
    const tail = `${l.pct}%${lv.withReset && l.reset ? ` · ${l.reset}` : ''}`
    limSvg.push(`<text x="${limX}" y="41" font-family="${MONO}" font-size="10.5" fill="${C.dim}">${esc(l.label)}</text><rect x="${bx}" y="34" width="${lv.barW}" height="6" rx="3" fill="${C.line}"/><rect x="${bx}" y="34" width="${l.pct > 0 ? Math.max(3, (lv.barW * l.pct) / 100) : 0}" height="6" rx="3" fill="${l.pct >= 85 ? C.err : C.accent}"/><text x="${bx + lv.barW + 8}" y="41" font-family="${MONO}" font-size="10.5" fill="${C.dim}">${esc(tail)}</text>`)
    limX += wItem
    limShown++
  }
  if (limShown < lims.length) limSvg.push(`<text x="${limX}" y="41" font-family="${MONO}" font-size="10.5" fill="${C.faint}">+${lims.length - limShown}</text>`)
  const limitBars = limSvg.join('')

  const hint = `${notes.length ? `📎 ${notes.length} reminder${notes.length === 1 ? '' : 's'} hidden · ` : ''}hover for details`
  seen.isPrimed = true

  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}" font-family="${SANS}">
  <defs>
    <filter id="glow" x="-200%" y="-200%" width="500%" height="500%"><feGaussianBlur stdDeviation="3" result="b"/><feMerge><feMergeNode in="b"/><feMergeNode in="SourceGraphic"/></feMerge></filter>
    <clipPath id="jar"><path d="M ${jx0} ${jTop} V ${jBottom - 16} Q ${jx0} ${jBottom} ${jx0 + 16} ${jBottom} H ${jx1 - 16} Q ${jx1} ${jBottom} ${jx1} ${jBottom - 16} V ${jTop} Z"/></clipPath>
    <clipPath id="lane"><rect x="${X0 - 10}" y="84" width="${W}" height="${foot - 92}"/></clipPath>
    <linearGradient id="shine" x1="0" y1="0" x2="1" y2="0"><stop offset="0" stop-color="#fff" stop-opacity=".1"/><stop offset="1" stop-color="#fff" stop-opacity="0"/></linearGradient>
  </defs>
  <style>
    .hl{opacity:0;transition:opacity .2s ease}
    .layer:hover .hl{opacity:1}
    .d{opacity:0;transform:translateY(18px);transition:opacity .25s ease,transform .45s cubic-bezier(.34,1.4,.64,1);pointer-events:none}
    .runbar{animation:glowbar 1s ease-in-out infinite}
    @keyframes glowbar{50%{opacity:.65}}
    .pulse{animation:pulse 1.4s ease-in-out infinite}
    @keyframes pulse{50%{opacity:.35}}
    .new{animation:enter .5s cubic-bezier(.34,1.4,.64,1) both}
    @keyframes enter{from{opacity:0;transform:translateY(8px)}to{opacity:1;transform:none}}
    ${cssLinks.join('\n    ')}
  </style>
  <rect width="${W}" height="${H}" fill="${C.bg}"/>
  <text x="18" y="27" font-family="${SANS}" font-size="17" font-weight="700" fill="${C.accent}">✳</text>
  <text x="38" y="26" font-family="${SANS}" font-size="13" font-weight="600" fill="${C.dim}" letter-spacing=".02em">Agent flow</text>
  <circle cx="132" cy="21" r="4.5" fill="${dot}"${now.state === 'work' ? ' class="pulse"' : ''}/>
  <text x="146" y="26" font-family="${SANS}" font-size="15" font-weight="600" fill="${C.fg}">${esc(cut(`${now.icon} ${now.text}`, W - 170, 8.2))}</text>
  ${limitBars}
  <line x1="0" y1="48" x2="${W}" y2="48" stroke="${C.line}"/>
  <rect x="0" y="49" width="150" height="${H - 49}" fill="${C.panel}"/>
  <line x1="150" y1="49" x2="150" y2="${H}" stroke="${C.line}"/>
  <text x="18" y="70" font-family="${SANS}" font-size="9.5" font-weight="700" letter-spacing=".1em" fill="${C.faint}">CONTEXT</text>
  <text x="18" y="96" font-family="${SANS}" font-size="26" font-weight="600" letter-spacing="-.02em" fill="${props.pct >= 85 ? C.err : C.fg}">${props.pct}%</text>
  <text x="18" y="112" font-family="${MONO}" font-size="11" fill="${C.dim}">${esc(cut(props.used, 128, 6.7))}</text>
  <text x="18" y="126" font-family="${MONO}" font-size="10" fill="${props.compactAt > 0 && props.liveTok / props.compactAt >= 0.85 ? C.err : C.faint}">${esc(cut(props.compactAt > 0 ? (props.compactAt > props.liveTok ? `${fmtTok(props.compactAt - props.liveTok)} to compaction` : 'at threshold') : props.compactAt < 0 ? 'measuring…' : 'compaction off', 128, 6.1))}</text>
  <path d="M ${jx0 - 4} ${jTop - 6} V ${jBottom - 16} Q ${jx0 - 4} ${jBottom + 4} ${jx0 + 16} ${jBottom + 4} H ${jx1 - 16} Q ${jx1 + 4} ${jBottom + 4} ${jx1 + 4} ${jBottom - 16} V ${jTop - 6}" fill="#fff" fill-opacity=".025" stroke="#fff" stroke-opacity=".16" stroke-width="1.5"/>
  <rect x="${jx0 - 10}" y="${jTop - 9}" width="${jx1 - jx0 + 20}" height="3" rx="1.5" fill="#fff" fill-opacity=".1"/>
  <g clip-path="url(#jar)">${layerSvg.join('')}${surface}${bubbles}<rect x="${jx0}" y="${jTop}" width="12" height="${jH - 18}" fill="url(#shine)"/></g>
  ${props.compactAt > 0 ? `<g><line x1="${jx0 - 6}" y1="${jBottom - props.compactAt * scale}" x2="${jx1 + 6}" y2="${jBottom - props.compactAt * scale}" stroke="${C.err}" stroke-width="1.5" stroke-dasharray="4 4"/><text x="${jx1 + 2}" y="${jBottom - props.compactAt * scale - 5}" font-family="${MONO}" font-size="9" fill="${C.err}" text-anchor="end">auto-compact</text></g>` : ''}
  ${([['tool', 'tools'], ['conv', 'chat'], ['note', 'notes'], ['agent', 'agents']] as [CtxKind, string][]).map(([k, n], i) => `<rect x="${18 + (i % 2) * 70}" y="${H - 36 + Math.floor(i / 2) * 16}" width="8" height="8" rx="2" fill="${KIND[k]}"/><text x="${30 + (i % 2) * 70}" y="${H - 28 + Math.floor(i / 2) * 16}" font-family="${SANS}" font-size="10.5" fill="${C.dim}">${esc(cut(n, 46, 5.8))}</text>`).join('')}
  <text x="${X0}" y="78" font-family="${MONO}" font-size="10.5" fill="${C.faint}">step</text>
  <text x="${sizeX}" y="78" font-family="${MONO}" font-size="10.5" fill="${C.faint}" text-anchor="end">context</text>
  ${ticks}
  <line x1="${X0 - 10}" y1="84" x2="${W}" y2="84" stroke="${C.line}"/>
  <g clip-path="url(#lane)">${rowSvg.join('\n  ')}${nowLine}</g>
  <line x1="${X0 - 10}" y1="${foot - 6}" x2="${W}" y2="${foot - 6}" stroke="${C.line}"/>
  <text x="${X0}" y="${foot + 14}" font-family="${MONO}" font-size="11.5" fill="${C.dim}">${esc(cut(props.foot, W - X0 - 14 - hint.length * 6 - 16, 7))}</text>
  <text x="${W - 14}" y="${foot + 14}" font-family="${SANS}" font-size="11" fill="${C.faint}" text-anchor="end">${esc(hint)}</text>
  ${flights.join('')}
  ${details.join('')}
</svg>`
}
