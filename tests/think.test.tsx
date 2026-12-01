import { expect, test } from 'claude-code/testing'

const paneProps = { title: 'x', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } as never
const textOf = (n: unknown): string =>
  typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : n && typeof n === 'object' ? textOf((n as { children?: unknown }).children ?? '') : ''

test('a thinking step shows what the model wrote into the context', async ($, on) => {
  on('turn.step', async function* (_$, e) {
    yield { kind: 'thinking', index: 0, text: 'I should read the file first.', ref: 1 } as never
    return { turnId: e.turnId, index: e.index, answer: '', toolUses: [{ name: 'Read', input: { file_path: '/tmp/a.py' } }], stopReason: 'tool_use', usage: { input_tokens: 10, output_tokens: 320, cache_read_input_tokens: 40000, cache_creation_input_tokens: 200 } } as never
  })
  on('tool.call', () => ({ result: 'print(1)' }) as never)
  for await (const _c of $.turn.step({ turnId: 't1', index: 0, model: 'claude-opus-5-5', messageCount: 3 } as never)) void _c
  await $.tool.call({ tool: 'Read', file_path: '/tmp/a.py', tool_use_id: 'r1' } as never)
  const ui = await $.ui.mount({ plugin: 'agent-flow', surface: 'terminal', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 110, rows: 40 } as never })
  await ui.resize({ columns: 110, rows: 40, in: 'jar' })
  await ui.advance(80 * 4)
  const lines = ((await ui.drawn({ in: 'jar' })) as { children?: unknown[] }).children!.map(textOf)
  const y = lines.findIndex(l => l.includes('Thinking'))
  await ui.pointer({ type: 'down', x: lines[y]!.indexOf('Thinking'), y, button: 'left', in: 'jar' } as never)
  const opened = ((await ui.drawn({ in: 'jar' })) as { children?: unknown[] }).children!.map(textOf).join('\n')
  expect(opened).toContain('THOUGHT')
  expect(opened).toContain('/10')
  expect(lines.join('\n')).toContain('+322 to context')
  expect(opened).not.toContain('(empty)')
  await ui.unmount()
})
