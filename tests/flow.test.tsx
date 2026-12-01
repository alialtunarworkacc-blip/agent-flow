import { expect, test } from 'claude-code/testing'

const paneProps = {
  title: 'Agent flow',
  isFocused: false,
  bodyColumns: 96,
  placement: 'dock',
  scroll: { offset: 0, bodyRows: 34 },
  view: {},
} as never

const textOf = (n: unknown): string =>
  typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : n && typeof n === 'object' ? textOf((n as { children?: unknown }).children ?? '') : ''
const linesOf = (tree: unknown) => ((tree as { children?: unknown[] }).children ?? []).map(textOf)

test('the jar fills, the flow lists the calls, a click opens the drawer', async ($, on) => {
  on('tool.call', (_$, e) => ({ result: `${String(e.tool)} output: ${'x'.repeat(e.tool === 'Read' ? 4000 : 400)}` }) as never)
  await $.tool.call({ tool: 'Read', file_path: '/a/b/login.py', tool_use_id: 'tu1' } as never)
  await $.tool.call({ tool: 'Grep', pattern: 'refresh_token', tool_use_id: 'tu2' } as never)

  const ui = await $.ui.mount({
    plugin: 'agent-flow',
    surface: 'terminal',
    component: 'Pane',
    requestId: 'agent-flow',
    props: paneProps,
    viewport: { columns: 140, rows: 40 } as never,
  })
  await ui.resize({ columns: 96, rows: 34, in: 'jar' })
  await ui.advance(80 * 3)
  await $.tool.call({ tool: 'Bash', command: 'pytest -q', description: 'run the tests', tool_use_id: 'tu3' } as never)
  await ui.advance(80 * 2)
  const mid = linesOf(await ui.drawn({ in: 'jar' })).join('\n')
  expect(mid).toMatch(/[●•]/)
  await ui.advance(80 * 14)
  const lines = linesOf(await ui.drawn({ in: 'jar' }))
  const all = lines.join('\n')
  expect(all).toContain('Read')
  expect(all).toContain('login.py')
  expect(all).toContain('Grep')
  expect(all).toContain('run the tests')
  expect(all).toMatch(/\+1\.0k|\+1k/)

  const y = lines.findIndex(l => l.includes('run the tests'))
  const x = lines[y]!.indexOf('run the tests')
  await ui.pointer({ type: 'down', x, y, button: 'left', in: 'jar' } as never)
  const opened = linesOf(await ui.drawn({ in: 'jar' })).join('\n')
  expect(opened).toContain('SENT')
  expect(opened).toContain('pytest -q')
  await ui.unmount()
})
