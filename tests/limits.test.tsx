import { expect, test } from 'claude-code/testing'

const paneProps = { title: 'x', isFocused: false, bodyColumns: 110, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } as never
const textOf = (n: unknown): string =>
  typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : n && typeof n === 'object' ? textOf((n as { children?: unknown }).children ?? '') : ''

test('plan limit windows draw as labelled bars under the title', async ($, on) => {
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 100, window: 200000, percent: 0 }, rateLimits: [] } }) as never)
  on('session.measure', () => ({ changed: [] }) as never)
  await $.session.measure({
    context: { tokens: 100, window: 200000, percent: 0 },
    rateLimits: [
      { kind: 'five_hour', percentUsed: 20, resetsAt: '2026-11-16T15:00:00+03:00' },
      { kind: 'seven_day_fable', percentUsed: 66, resetsAt: '2026-11-20T10:00:00+03:00' },
      { kind: 'seven_day', percentUsed: 61, resetsAt: '2026-11-20T10:00:00+03:00' },
    ],
    changed: [],
  } as never)
  const ui = await $.ui.mount({ plugin: 'agent-flow', surface: 'terminal', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 140, rows: 30 } as never })
  await ui.resize({ columns: 140, rows: 30, in: 'jar' })
  const lines = textOf(await ui.drawn({ in: 'jar' })).split('\n')
  const row = lines.find(l => l.includes('All models'))
  expect(row).toBeDefined()
  expect(row).toContain('61%')
  expect(row!.indexOf('All models')).toBeLessThan(row!.indexOf('Fable'))
  expect(row).toContain('66%')
})

test('the desktop pane draws the same limit bars', async ($, on) => {
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 100, window: 200000, percent: 0 }, rateLimits: [] } }) as never)
  on('session.measure', () => ({ changed: [] }) as never)
  await $.session.measure({
    context: { tokens: 100, window: 200000, percent: 0 },
    rateLimits: [{ kind: 'seven_day', percentUsed: 91, resetsAt: '2026-11-20T10:00:00+03:00' }],
    changed: [],
  } as never)
  const ui = await $.ui.mount({ plugin: 'agent-flow', surface: 'desktop', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 120, rows: 40 } as never })
  await ui.redraw()
  const source = String((await ui.find({ type: 'Svg' }))?.props.source)
  expect(source).toContain('All models')
  expect(source).toContain('91%')
  await ui.unmount()
})

const three = [
  { kind: 'five_hour', percentUsed: 20, resetsAt: '2026-11-16T15:00:00+03:00' },
  { kind: 'seven_day_fable', percentUsed: 66, resetsAt: '2026-11-20T10:00:00+03:00' },
  { kind: 'seven_day', percentUsed: 61, resetsAt: '2026-11-20T10:00:00+03:00' },
]
const withLimits = async ($: any, on: any, rateLimits: unknown[]) => {
  on('session.usage', () => ({ value: { startedAt: 0, context: { tokens: 100, window: 200000, percent: 0 }, rateLimits: [] } }) as never)
  on('session.measure', () => ({ changed: [] }) as never)
  await $.session.measure({ context: { tokens: 100, window: 200000, percent: 0 }, rateLimits, changed: [] } as never)
}

test('desktop: three limit windows never overlap and stay in the header strip', async ($, on) => {
  await withLimits($, on, three)
  const ui = await $.ui.mount({ plugin: 'agent-flow', surface: 'desktop', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 120, rows: 40 } as never })
  await ui.redraw()
  const source = String((await ui.find({ type: 'Svg' }))?.props.source)
  const items = [...source.matchAll(/<text x="([\d.]+)" y="41"[^>]*>([^<]*)<\/text>/g)].map(m => ({ x: Number(m[1]), end: Number(m[1]) + [...m[2]!].length * 6.4 }))
  expect(items.length).toBeGreaterThanOrEqual(6)
  for (let i = 1; i < items.length; i++) expect(items[i]!.x).toBeGreaterThanOrEqual(items[i - 1]!.end)
  expect(items.at(-1)!.end).toBeLessThanOrEqual(760)
  await ui.unmount()
})

test('desktop: a percent outside 0..100 is clamped and a non-finite one is hidden', async ($, on) => {
  await withLimits($, on, [
    { kind: 'five_hour', percentUsed: 250, resetsAt: '2026-11-16T15:00:00+03:00' },
    { kind: 'seven_day', percentUsed: Number.NaN, resetsAt: '2026-11-20T10:00:00+03:00' },
  ])
  const ui = await $.ui.mount({ plugin: 'agent-flow', surface: 'desktop', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 120, rows: 40 } as never })
  await ui.redraw()
  const source = String((await ui.find({ type: 'Svg' }))?.props.source)
  expect(source).toContain('>100%')
  expect(source).not.toContain('NaN')
  expect(source).not.toContain('250%')
  await ui.unmount()
})

test('terminal: windows that do not fit are counted as +N, not dropped silently', async ($, on) => {
  await withLimits($, on, three)
  const ui = await $.ui.mount({ plugin: 'agent-flow', surface: 'terminal', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 90, rows: 30 } as never })
  await ui.resize({ columns: 90, rows: 30, in: 'jar' })
  const text = textOf(await ui.drawn({ in: 'jar' }))
  expect(text).toContain('All models')
  expect(text).toMatch(/61%[^+]*\+1/)
  await ui.unmount()
})
