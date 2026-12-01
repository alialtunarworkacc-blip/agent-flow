import { expect, test } from 'claude-code/testing'

const paneProps = { title: 'x', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 30 }, view: {} } as never
const textOf = (n: unknown): string =>
  typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : n && typeof n === 'object' ? textOf((n as { children?: unknown }).children ?? '') : ''

async function open($: never, word: string, pages = 0) {
  const ui = await ($ as any).ui.mount({ plugin: 'agent-flow', surface: 'terminal', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 110, rows: 40 } })
  await ui.resize({ columns: 110, rows: 40, in: 'jar' })
  await ui.advance(80 * 4)
  const lines = ((await ui.drawn({ in: 'jar' })) as { children?: unknown[] }).children!.map(textOf)
  const y = lines.findIndex(l => l.includes(word))
  await ui.pointer({ type: 'down', x: lines[y]!.indexOf(word), y, button: 'left', in: 'jar' })
  for (let i = 0; i < pages; i++) await ui.key({ key: 'pagedown', in: 'jar' })
  await ui.advance(80)
  const opened = ((await ui.drawn({ in: 'jar' })) as { children?: unknown[] }).children!.map(textOf).join('\n')
  await ui.unmount()
  return opened
}

test('a failed model request says so instead of an empty drawer', async ($, on) => {
  on('turn.step', async function* () { throw new Error('overloaded') })
  await expect((async () => { for await (const _c of $.turn.step({ turnId: 't', index: 0, model: 'm', messageCount: 1 } as never)) void _c })()).rejects.toThrow()
  const opened = await open($ as never, 'Thinking')
  expect(opened).toContain('request failed')
  expect(opened).not.toContain('(empty)')
  expect(opened).not.toContain('not back yet')
})

test('a tool that throws, and a long result that is cut, both say so', async ($, on) => {
  on('tool.call', (_$, e) => { if (e.tool === 'Bash') throw new Error('spawn failed'); return { result: `${'y\n'.repeat(3)}${'z'.repeat(5000)}` } as never })
  await expect($.tool.call({ tool: 'Bash', command: 'ls', tool_use_id: 'b1' } as never)).rejects.toThrow()
  await $.tool.call({ tool: 'Read', file_path: '/tmp/long.txt', tool_use_id: 'r1' } as never)
  expect(await open($ as never, 'ls')).toContain('error while the tool ran')
  expect(await open($ as never, 'long.txt', 4)).toContain('4406 more characters')
})
