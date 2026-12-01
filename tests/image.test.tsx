import { expect, test } from 'claude-code/testing'

const paneProps = { title: 'x', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } as never
const textOf = (n: unknown): string =>
  typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : n && typeof n === 'object' ? textOf((n as { children?: unknown }).children ?? '') : ''

test('an image result says so instead of "not back yet"', async ($, on) => {
  on('tool.call', () => ({ result: { type: 'image', file: { base64: 'iVBORw0KGgo', type: 'image/png' } } }) as never)
  await $.tool.call({ tool: 'Read', file_path: '/tmp/shot.png', tool_use_id: 'img1' } as never)
  const ui = await $.ui.mount({ plugin: 'agent-flow', surface: 'terminal', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 110, rows: 32 } as never })
  await ui.resize({ columns: 100, rows: 30, in: 'jar' })
  await ui.advance(80 * 4)
  const lines = ((await ui.drawn({ in: 'jar' })) as { children?: unknown[] }).children!.map(textOf)
  const y = lines.findIndex(l => l.includes('shot.png'))
  await ui.pointer({ type: 'down', x: lines[y]!.indexOf('shot.png'), y, button: 'left', in: 'jar' } as never)
  const opened = ((await ui.drawn({ in: 'jar' })) as { children?: unknown[] }).children!.map(textOf).join('\n')
  expect(opened).toContain('image returned')
  expect(opened).not.toContain('not back yet')
  await ui.unmount()
})
