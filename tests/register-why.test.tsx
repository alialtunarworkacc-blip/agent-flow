import { expect, test } from 'claude-code/testing'

const paneProps = { title: 'Agent flow', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } as never
const textOf = (n: unknown): string =>
  typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : n && typeof n === 'object' ? textOf((n as { children?: unknown }).children ?? '') : ''

test('a reply that starts "Ok. …" still gives a short reason, never the whole reply', async ($, on) => {
  on('tool.call', () => ({ result: 'ok' }) as never)
  on('process.run', () => ({ value: { exitCode: 128, stdout: '', stderr: '' } }) as never)
  const reply = `Ok. Now I will move the port into the settings object so the service reads it from one place. ${'More detail follows here. '.repeat(40)}`
  await $.session.append({ door: 'response', message: { role: 'assistant', type: 'assistant', content: [{ type: 'text', text: reply }] } } as never)
  await $.tool.call({ tool: 'Edit', file_path: '/tmp/none/c.py', old_string: 'a = 1', new_string: 'a = 2', tool_use_id: 'f1' } as never)
  const ui = await $.ui.mount({ plugin: 'agent-flow', surface: 'terminal', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 110, rows: 40 } as never })
  await ui.resize({ columns: 100, rows: 40, in: 'jar' })
  await ui.post({ tab: 'files' }, { in: 'jar' })
  await ui.redraw()
  await ui.resize({ columns: 100, rows: 40, in: 'files' })
  await ui.redraw()
  const list = textOf(await ui.drawn({ in: 'files' }))
  expect(list).toContain('Now I will move the port')
  expect(list).not.toContain('More detail follows')
  await ui.unmount()
})
