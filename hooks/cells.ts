// Cell helpers both surface modules draw with: wide glyphs, fitting and
// wrapping text to cells, colour mixing, and a canvas of cells that becomes
// runs of Text.

export type Cell = { ch: string; fg?: string; bg?: string; bold?: boolean }

// Two cells: emoji and the East Asian wide blocks the terminal draws double width.
const WIDE: [number, number][] = [
  [0x1100, 0x115f], [0x231a, 0x231b], [0x23e9, 0x23f3], [0x23f8, 0x23fa], [0x25fd, 0x25fe], [0x2614, 0x2615],
  [0x2648, 0x2653], [0x267f, 0x267f], [0x2693, 0x2693], [0x26a1, 0x26a1], [0x26aa, 0x26ab], [0x26bd, 0x26be],
  [0x26c4, 0x26c5], [0x26ce, 0x26ce], [0x26d4, 0x26d4], [0x26ea, 0x26ea], [0x26f2, 0x26f3], [0x26f5, 0x26f5],
  [0x26fa, 0x26fa], [0x26fd, 0x26fd], [0x2705, 0x2705], [0x270a, 0x270b], [0x2728, 0x2728], [0x274c, 0x274c],
  [0x274e, 0x274e], [0x2753, 0x2755], [0x2757, 0x2757], [0x2795, 0x2797], [0x27b0, 0x27b0], [0x27bf, 0x27bf],
  [0x2b1b, 0x2b1c], [0x2b50, 0x2b50], [0x2b55, 0x2b55], [0x2e80, 0xa4cf], [0xac00, 0xd7a3], [0xf900, 0xfaff],
  [0xfe30, 0xfe6f], [0xff00, 0xff60], [0xffe0, 0xffe6], [0x20000, 0x3fffd],
]
export const isWide = (ch: string) => {
  const cp = ch.codePointAt(0) ?? 0
  return cp >= 0x1f300 || WIDE.some(([a, b]) => cp >= a && cp <= b)
}
// zero width: joiners, variation selector, combining marks
export const isZero = (ch: string) => {
  const cp = ch.codePointAt(0) ?? 0
  return cp === 0x200d || cp === 0xfe0f || cp === 0x200b || (cp >= 0x300 && cp <= 0x36f)
}
export const chars = (text: string) => [...text].filter(ch => !isZero(ch))
export const cellsOf = (text: string) => chars(text).reduce((n, ch) => n + (isWide(ch) ? 2 : 1), 0)
export const fit = (text: string, cells: number) => {
  if (cells <= 0) return ''
  if (cellsOf(text) <= cells) return text
  let out = ''
  let used = 0
  for (const ch of chars(text)) {
    const w = isWide(ch) ? 2 : 1
    if (used + w > cells - 1) break
    out += ch
    used += w
  }
  return `${out}…`
}
export const wrap = (text: string, cells: number, max: number) => {
  const out: string[] = []
  for (const para of text.split('\n')) {
    // tabs become spaces; \r, ESC and the other control characters never reach the pane
    let rest = [...para.replace(/\t/g, '  ').replace(/[\u0000-\u0008\u000b-\u001f\u007f-\u009f]/g, '')]
    if (rest.length === 0) out.push('')
    while (rest.length > 0 && out.length < max) {
      let take = 0
      let used = 0
      for (const ch of rest) {
        const w = isZero(ch) ? 0 : isWide(ch) ? 2 : 1
        if (used + w > cells) break
        used += w
        take++
      }
      take = Math.max(1, take)
      out.push(rest.slice(0, take).join(''))
      rest = rest.slice(take)
    }
    if (out.length >= max) break
  }
  return out
}
export const mix = (a: string, b: string, t: number) => {
  const pa = parseInt(a.slice(1), 16)
  const pb = parseInt(b.slice(1), 16)
  const ch = (s: number) => Math.round(((pa >> s) & 255) * (1 - t) + ((pb >> s) & 255) * t)
  return `#${((ch(16) << 16) | (ch(8) << 8) | ch(0)).toString(16).padStart(6, '0')}`
}
export const fmtTok = (n: number) => {
  if (n < 1000) return `${n}`
  const k = n / 1000
  if (Math.round(k) >= 1000) return `${(n / 1e6).toFixed(1)}M`
  return `${k < 9.95 ? k.toFixed(1) : Math.round(k)}k`
}
export const STEPS_S = [1, 2, 5, 10, 15, 20, 30, 60, 120, 300, 600, 900, 1800, 3600]
export const niceStep = (spanMs: number) => (STEPS_S.find(s => (spanMs / 1000) / s <= 5) ?? 3600) * 1000
export const fmtTick = (ms: number) => {
  const s = Math.round(ms / 1000)
  return s < 60 ? `${s}s` : `${Math.floor(s / 60)}:${String(s % 60).padStart(2, '0')}`
}

export class Canvas {
  readonly rows: Cell[][]
  // rows outside [y0, y1) take nothing while set: a scrolled list draws through it
  clip: { y0: number; y1: number } | null = null
  constructor(
    readonly w: number,
    readonly h: number,
    readonly bg: string,
  ) {
    this.rows = Array.from({ length: h }, () => Array.from({ length: w }, () => ({ ch: ' ', bg })))
  }
  put(x: number, y: number, c: Cell) {
    const row = this.rows[y]
    if (!row || x < 0 || x >= this.w) return
    if (this.clip && (y < this.clip.y0 || y >= this.clip.y1)) return
    const prev = row[x]
    row[x] = { ...c, bg: c.bg ?? prev?.bg }
    if (isWide(c.ch)) {
      if (x + 1 < this.w) row[x + 1] = { ch: '', bg: c.bg ?? prev?.bg }
      else row[x] = { ch: ' ', bg: c.bg ?? prev?.bg }
    }
  }
  text(x: number, y: number, s: string, style: Omit<Cell, 'ch'> = {}) {
    let at = x
    for (const ch of chars(s)) {
      this.put(at, y, { ch, ...style })
      at += isWide(ch) ? 2 : 1
    }
    return at
  }
  fill(x: number, y: number, w: number, bg: string) {
    for (let i = 0; i < w; i++) this.put(x + i, y, { ch: ' ', bg })
  }
}

