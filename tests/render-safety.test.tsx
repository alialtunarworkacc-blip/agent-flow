import { expect, test } from 'claude-code/testing'

import { cellsOf, fmtTok, isWide, wrap } from '../hooks/cells'

const paneProps = { title: 'x', isFocused: false, bodyColumns: 110, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } as never
const textOf = (n: unknown): string =>
  typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : n && typeof n === 'object' ? textOf((n as { children?: unknown }).children ?? '') : ''
// eslint-disable-next-line no-control-regex
const CONTROL = /[\u0000-\u0008\u000b\u000c\u000e-\u001f\u007f]/

const measure = async ($: any, on: any, threshold: number | undefined, tokens: number, limits: unknown[] = []) => {
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens, window: 200000, percent: 0, breakdown: { autoCompactThreshold: threshold } }, rateLimits: [] } }) as never)
  on('session.measure', () => ({ changed: [] }) as never)
  await $.session.measure({ context: { tokens, window: 200000, percent: 0 }, rateLimits: limits, changed: [] } as never)
}

test('control characters in tool output keep the desktop SVG well formed and the terminal pane clean', async ($, on) => {
  on('tool.call', () => ({ result: 'out \u001b[31mred\u0001\u0000 \u000b \u007f tail' }) as never)
  await $.tool.call({ tool: 'Bash', command: 'ls \u001b[0m', description: 'colour\u0008', tool_use_id: 'c1' } as never)
  const desk = await $.ui.mount({ plugin: 'agent-flow', surface: 'desktop', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 120, rows: 40 } as never })
  await desk.redraw()
  const source = String((await desk.find({ type: 'Svg' }))?.props.source)
  expect(source).toContain('red')
  expect(source).not.toMatch(CONTROL)
  await desk.unmount()
})

test('wrap drops control characters and never splits a surrogate pair', () => {
  expect(wrap('a\r\u001b[31mb\u0001c', 20, 5).join('')).not.toMatch(CONTROL)
  const lines = wrap('😀😀😀', 1, 5)
  expect(lines).toEqual(['😀', '😀', '😀'])
})

test('wide glyphs count two cells, joiners and combining marks none', () => {
  for (const ch of ['⏳', '⌚', '✅', '⭐', '漢', '한', 'Ａ', '😀']) expect(isWide(ch)).toBe(true)
  for (const ch of ['a', '─', '█', '…']) expect(isWide(ch)).toBe(false)
  expect(cellsOf('⏳ Working')).toBe(10)
  expect(cellsOf('é')).toBe(1)
  expect(cellsOf('a‍b️')).toBe(2)
})

test('token counts round without carrying into the wrong unit', () => {
  expect(fmtTok(999)).toBe('999')
  expect(fmtTok(1000)).toBe('1.0k')
  expect(fmtTok(9949)).toBe('9.9k')
  expect(fmtTok(9999)).toBe('10k')
  expect(fmtTok(15400)).toBe('15k')
  expect(fmtTok(999999)).toBe('1.0M')
  expect(fmtTok(1500000)).toBe('1.5M')
})

const sidebarTexts = (source: string) =>
  [...source.matchAll(/<text x="([\d.]+)" y="([\d.]+)"([^>]*)>([^<]*)<\/text>/g)]
    .filter(m => Number(m[1]) < 150 && Number(m[2]) > 49 && !m[3]!.includes('text-anchor'))
    .map(m => ({ x: Number(m[1]), size: Number(/font-size="([\d.]+)"/.exec(m[3]!)?.[1]), text: m[4]! }))

const states: [string, 'none' | { threshold?: number; tokens: number }, string][] = [
  ['measuring', 'none', 'measuring'],
  ['near the threshold', { threshold: 150000, tokens: 1000 }, 'to compaction'],
  ['past the threshold', { threshold: 150000, tokens: 160000 }, 'at threshold'],
  ['compaction off', { tokens: 1000 }, 'compaction off'],
]
for (const [name, state, expected] of states) {
  test(`desktop sidebar text stays left of the divider: ${name}`, async ($, on) => {
    if (state !== 'none') await measure($, on, state.threshold, state.tokens)
    const ui = await $.ui.mount({ plugin: 'agent-flow', surface: 'desktop', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 120, rows: 40 } as never })
    await ui.redraw()
    const items = sidebarTexts(String((await ui.find({ type: 'Svg' }))?.props.source))
    expect(items.some(t => t.text.includes(expected))).toBe(true)
    // 0.62 of the font size is a generous per-character width for both families
    for (const t of items) expect(t.x + [...t.text].length * t.size * 0.62).toBeLessThanOrEqual(150)
    await ui.unmount()
  })
}

test('singular forms: one reminder, one earlier task', async ($, on) => {
  on('tool.call', () => ({ result: 'ok' }) as never)
  await $.tool.call({ tool: 'Bash', command: 'ls', description: 'one', tool_use_id: 's1' } as never)
  const ui = await $.ui.mount({ plugin: 'agent-flow', surface: 'desktop', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 120, rows: 40 } as never })
  await ui.redraw()
  const source = String((await ui.find({ type: 'Svg' }))?.props.source)
  expect(source).not.toContain('1 reminders')
  expect(source).not.toContain('1 earlier tasks')
  await ui.unmount()
})
