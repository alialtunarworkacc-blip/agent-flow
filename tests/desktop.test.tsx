import { expect, test } from 'claude-code/testing'

const paneProps = { title: 'Agent flow', isFocused: false, bodyColumns: 96, placement: 'dock', scroll: { offset: 0, bodyRows: 38 }, view: {} } as never

test('the desktop pane is one animated SVG with the jar and the flow', async ($, on) => {
  on('tool.call', (_$, e) => ({ result: `${String(e.tool)} output: ${'line '.repeat(e.tool === 'Read' ? 700 : 60)}` }) as never)
  const ui = await $.ui.mount({ plugin: 'agent-flow', surface: 'desktop', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 120, rows: 40 } as never })
  await $.tool.call({ tool: 'Read', file_path: '/src/auth/login.py', tool_use_id: 'tu1' } as never)
  await $.tool.call({ tool: 'Grep', pattern: 'refresh_token', tool_use_id: 'tu2' } as never)
  await $.tool.call({ tool: 'Bash', command: 'pytest -q tests/auth', description: 'run the tests', tool_use_id: 'tu3' } as never)
  await ui.redraw()
  const first = String((await ui.find({ type: 'Svg' }))?.props.source)
  expect(first).toContain('animateMotion')
  await ui.redraw()
  const svg = await ui.find({ type: 'Svg' })
  expect(svg).toBeDefined()
  const source = String(svg?.props.source)
  expect(source).toContain('login.py')
  expect(source).toContain('run the tests')
  expect(source.length).toBeLessThan(131072)
  await ui.unmount()
})
