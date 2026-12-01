import { expect, test } from 'claude-code/testing'

const paneProps = { title: 'Agent flow', isFocused: false, bodyColumns: 240, placement: 'dock', scroll: { offset: 0, bodyRows: 110 }, view: {} } as never

test('a very wide, tall pane with a long run still draws', async ($, on) => {
  on('tool.call', (_$, e) => ({ result: `${String(e.tool)} ${'output '.repeat(300)}` }) as never)
  for (let i = 0; i < 40; i++) {
    const tool = ['Read', 'Grep', 'Bash', 'Edit'][i % 4]
    await $.tool.call({ tool, file_path: `/src/a/file${i}.py`, pattern: `p${i}`, command: `cmd ${i}`, description: `step ${i}`, old_string: 'a', new_string: 'b', tool_use_id: `t${i}` } as never)
  }
  const ui = await $.ui.mount({ plugin: 'agent-flow', surface: 'terminal', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 260, rows: 80 } as never })
  await ui.resize({ columns: 260, rows: 110, in: 'jar' })
  await ui.advance(80 * 20)
  const tree = await ui.drawn({ in: 'jar' })
  const size = JSON.stringify(tree).length
  expect(size).toBeLessThan(100000)
  await ui.unmount()
})

test('a task too long for the props budget still draws, newest steps openable', async ($, on) => {
  on('tool.call', (_$, e) => ({ result: `${String(e.tool)} ${'output '.repeat(300)}` }) as never)
  // a command with no description becomes the row's label whole
  await $.tool.call({ tool: 'Bash', command: `cat <<'X'\n${'long line '.repeat(4000)}\nX`, tool_use_id: 'huge' } as never)
  for (let i = 0; i < 160; i++) await $.tool.call({ tool: 'Bash', command: `cmd ${i} ${'x'.repeat(400)}`, description: `step ${i}`, tool_use_id: `t${i}` } as never)
  const ui = await $.ui.mount({ plugin: 'agent-flow', surface: 'terminal', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 240, rows: 110 } as never })
  await ui.resize({ columns: 240, rows: 110, in: 'jar' })
  await ui.advance(160)
  const textOf = (n: unknown): string =>
    typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : n && typeof n === 'object' ? textOf((n as { children?: unknown }).children ?? '') : ''
  const lines = ((await ui.drawn({ in: 'jar' })) as { children?: unknown[] }).children!.map(textOf)
  const y = lines.findIndex(l => l.includes('step 159'))
  expect(y).toBeGreaterThan(0)
  await ui.pointer({ type: 'down', x: lines[y]!.indexOf('step 159'), y, button: 'left', in: 'jar' })
  await ui.advance(80)
  const opened = ((await ui.drawn({ in: 'jar' })) as { children?: unknown[] }).children!.map(textOf).join('\n')
  expect(opened).toContain('output')
  await ui.unmount()
})

test('a task too long for the props budget keeps a preview on its oldest drawn step too', async ($, on) => {
  on('tool.call', (_$, e) => ({ result: `${String(e.tool)} ${'output '.repeat(300)}` }) as never)
  for (let i = 0; i < 160; i++) await $.tool.call({ tool: 'Bash', command: `cmd ${i} ${'x'.repeat(400)}`, description: `step ${i}`, tool_use_id: `t${i}` } as never)
  const ui = await $.ui.mount({ plugin: 'agent-flow', surface: 'terminal', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 240, rows: 200 } as never })
  await ui.resize({ columns: 240, rows: 200, in: 'jar' })
  await ui.advance(160)
  const textOf = (n: unknown): string =>
    typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : n && typeof n === 'object' ? textOf((n as { children?: unknown }).children ?? '') : ''
  const lines = ((await ui.drawn({ in: 'jar' })) as { children?: unknown[] }).children!.map(textOf)
  // the oldest step still on screen, not the newest few
  const y = lines.findIndex(l => /step \d+/.test(l))
  expect(y).toBeGreaterThan(0)
  // the drawn tree carries the pane's three header lines above the canvas rows
  await ui.pointer({ type: 'down', x: lines[y]!.search(/step \d+/), y: y + 3, button: 'left', in: 'jar' })
  await ui.advance(80)
  const opened = ((await ui.drawn({ in: 'jar' })) as { children?: unknown[] }).children!.map(textOf).join('\n')
  expect(opened).not.toContain('panel limit')
  expect(opened).toMatch(/cmd \d+ x/)
  expect(opened).toContain('output')
  await ui.unmount()
})
