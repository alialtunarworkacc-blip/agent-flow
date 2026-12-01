import { expect, test } from 'claude-code/testing'

const paneProps = { title: 'x', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } as never
const textOf = (n: unknown): string =>
  typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : n && typeof n === 'object' ? textOf((n as { children?: unknown }).children ?? '') : ''
const screen = async (ui: { drawn: (s: { in: string }) => Promise<unknown> }) => ((await ui.drawn({ in: 'jar' })) as { children?: unknown[] }).children!.map(textOf).join('\n')

test('g opens the task list and l brings the live view back', async ($, on) => {
  on('tool.call', () => ({ result: 'ok' }) as never)
  await $.tool.call({ tool: 'Bash', command: 'ls', description: 'list the files', tool_use_id: 'n1' } as never)
  const ui = await $.ui.mount({ plugin: 'agent-flow', surface: 'terminal', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 110, rows: 32 } as never })
  await ui.resize({ columns: 100, rows: 30, in: 'jar' })
  await ui.post({ nav: 'list' }, { in: 'jar' })
  await ui.redraw()
  await ui.advance(160)
  expect(await screen(ui)).toContain('TASKS')
  expect(await screen(ui)).toContain('Tasks')
  await ui.post({ nav: 'live' }, { in: 'jar' })
  await ui.redraw()
  await ui.advance(160)
  const live = await screen(ui)
  expect(live).not.toContain('TASKS')
  expect(live).toContain('list the files')
  await ui.unmount()
})
