import { expect, test } from 'claude-code/testing'

const paneProps = { title: 'Agent flow', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } as never
const textOf = (n: unknown): string =>
  typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : n && typeof n === 'object' ? textOf((n as { children?: unknown }).children ?? '') : ''
const out = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '' } }) as never

type Body = Extract<Parameters<typeof test>[1], (...args: any) => any>
async function openFiles($: Parameters<Body>[0]) {
  const ui = await $.ui.mount({ plugin: 'agent-flow', surface: 'terminal', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 110, rows: 40 } as never })
  await ui.resize({ columns: 100, rows: 40, in: 'jar' })
  await ui.post({ tab: 'files' }, { in: 'jar' })
  await ui.redraw()
  await ui.resize({ columns: 100, rows: 40, in: 'files' })
  return ui
}

test('hundreds of changed files still draw, and the list says it is cut', async ($, on) => {
  on('tool.call', () => ({ result: 'ok' }) as never)
  const N = 900
  const names = Array.from({ length: N }, (_, i) => `packages/service-${String(i).padStart(4, '0')}/src/components/handlers/request-handler-${i}.ts`)
  on('process.run', (_$, e) => {
    const cmd = e.argv.join(' ')
    if (cmd.startsWith('git rev-parse')) return out('/repo\nmain\n')
    if (cmd.startsWith('git diff --numstat')) return out(names.map(n => `3\t1\t${n}`).join('\n'))
    if (cmd.startsWith('git diff --name-status')) return out(names.map(n => `M\t${n}`).join('\n'))
    return out('')
  })
  await $.tool.call({ tool: 'Bash', command: 'true', description: 'warm-up', tool_use_id: 'b0' } as never)
  const ui = await openFiles($)
  const screen = textOf(await ui.drawn({ in: 'files' }))
  expect(screen).toContain(`${N} files`)
  const m = /\+(\d+) more/.exec(screen)
  expect(m).not.toBeNull()
  const hidden = Number(m![1])
  expect(hidden).toBeGreaterThan(0)
  expect(hidden).toBeLessThan(N)
  expect(screen).toContain('request-handler-0.ts')
  await ui.unmount()
})

test('a file changed again by a Bash call shows the new diff when reopened', async ($, on) => {
  on('tool.call', () => ({ result: 'ok' }) as never)
  let round = 0
  on('process.run', (_$, e) => {
    const cmd = e.argv.join(' ')
    if (cmd.startsWith('git rev-parse')) return out('/repo\nmain\n')
    if (cmd.startsWith('git diff --numstat')) return out(`${round + 1}\t0\tsrc/ş dosya.ts\n`)
    if (cmd.startsWith('git diff --name-status')) return out('M\tsrc/ş dosya.ts\n')
    if (cmd.startsWith('git ls-files')) return out('')
    if (cmd.startsWith('git diff HEAD')) return out(`@@ -1,1 +1,${round + 2} @@\n-old\n+${round === 0 ? 'FIRST VERSION' : 'SECOND VERSION'}\n`)
    return out('', 1)
  })
  await $.tool.call({ tool: 'Bash', command: 'true', description: 'one', tool_use_id: 'b0' } as never)
  round = 0
  await $.tool.call({ tool: 'Bash', command: 'echo', description: 'two', tool_use_id: 'b1' } as never)
  const ui = await openFiles($)
  await ui.post({ open: '/repo/src/ş dosya.ts' }, { in: 'files' })
  await ui.redraw()
  await ui.redraw()
  expect(textOf(await ui.drawn({ in: 'files' }))).toContain('FIRST VERSION')
  round = 1
  await $.tool.call({ tool: 'Bash', command: 'echo again', description: 'three', tool_use_id: 'b2' } as never)
  await ui.post({ back: true }, { in: 'files' })
  await ui.redraw()
  await ui.post({ open: '/repo/src/ş dosya.ts' }, { in: 'files' })
  await ui.redraw()
  await ui.redraw()
  const screen = textOf(await ui.drawn({ in: 'files' }))
  expect(screen).toContain('SECOND VERSION')
  expect(screen).not.toContain('FIRST VERSION')
  await ui.unmount()
})

test('untracked files count their lines without the trailing newline, and an unknown count is retried', async ($, on) => {
  on('tool.call', () => ({ result: 'ok' }) as never)
  let readable = false
  on('process.run', (_$, e) => {
    const cmd = e.argv.join(' ')
    if (cmd.startsWith('git rev-parse')) return out('/repo\nmain\n')
    if (cmd.startsWith('git ls-files')) return out('"\\305\\237.txt"\nlater.txt\n')
    return out('')
  })
  on('fs.stat', (_$, e) => (e.path.endsWith('later.txt') && !readable ? ({ deny: 'unreadable' } as never) : ({ value: { size: 10 } } as never)))
  on('fs.read', () => ({ value: 'a\nb\nc\n' }) as never)
  await $.tool.call({ tool: 'Bash', command: 'true', description: 'one', tool_use_id: 'b0' } as never)
  const ui = await openFiles($)
  const total = async () => {
    await ui.redraw()
    return /(\d+) files?\s+\+(\d+)/.exec(textOf(await ui.drawn({ in: 'files' })))
  }
  // "a\nb\nc\n" is three lines, not four; the file that could not be read counts for nothing yet
  const first = await total()
  expect(first?.[1]).toBe('2')
  expect(first?.[2]).toBe('3')
  readable = true
  await $.tool.call({ tool: 'Bash', command: 'true', description: 'two', tool_use_id: 'b1' } as never)
  expect((await total())?.[2]).toBe('6')
  await ui.unmount()
})

test('Enter on a bare "12: " sends nothing and asks for a comment', async ($, on) => {
  on('tool.call', () => ({ result: 'ok' }) as never)
  on('process.run', () => out('', 128))
  const filled: string[] = []
  on('prompt.fill', (_$, e) => {
    filled.push(e.text)
    return { isFilled: true, text: e.text, cursor: e.text.length } as never
  })
  await $.tool.call({ tool: 'Edit', file_path: '/tmp/none/c.py', old_string: 'a = 1', new_string: 'a = 2', tool_use_id: 'f1' } as never)
  const ui = await openFiles($)
  await ui.post({ open: '/tmp/none/c.py' }, { in: 'files' })
  await ui.redraw()
  await ui.post({ line: 1 }, { in: 'files' })
  await ui.redraw()
  await ui.input({ key: 'comment', text: '1: ' })
  await ui.redraw()
  expect(filled).toHaveLength(0)
  expect(textOf(await ui.drawn({ in: 'files' }))).toContain('Write a comment first')
  expect((await ui.find({ type: 'Input', key: 'comment' }))?.props.value).toBe('1: ')
  // another file starts a blank draft
  await ui.post({ back: true }, { in: 'files' })
  await ui.post({ open: '/tmp/none/c.py' }, { in: 'files' })
  await ui.redraw()
  expect((await ui.find({ type: 'Input', key: 'comment' }))?.props.value).toBe('')
  await ui.unmount()
})

test('a wide pane shows the list and the first file\'s diff together; a narrow one does not split', async ($, on) => {
  on('tool.call', () => ({ result: 'ok' }) as never)
  on('process.run', () => out('', 128))
  await $.tool.call({ tool: 'Edit', file_path: '/tmp/none/older.py', old_string: 'a = 1', new_string: 'a = OLDER_EDIT', tool_use_id: 'f1' } as never)
  await $.tool.call({ tool: 'Edit', file_path: '/tmp/none/newer.py', old_string: 'b = 1', new_string: 'b = NEWER_EDIT', tool_use_id: 'f2' } as never)
  const ui = await openFiles($)
  await ui.resize({ columns: 120, rows: 40, in: 'files' })
  await ui.redraw()
  await ui.redraw()
  const wide = textOf(await ui.drawn({ in: 'files' }))
  expect(wide).toContain('older.py')
  expect(wide).toContain('NEWER_EDIT')
  expect(wide).not.toContain('OLDER_EDIT')
  await ui.post({ open: '/tmp/none/older.py' }, { in: 'files' })
  await ui.redraw()
  const switched = textOf(await ui.drawn({ in: 'files' }))
  expect(switched).toContain('OLDER_EDIT')
  expect(switched).not.toContain('NEWER_EDIT')
  await ui.resize({ columns: 80, rows: 40, in: 'files' })
  await ui.post({ back: true }, { in: 'files' })
  await ui.redraw()
  const narrow = textOf(await ui.drawn({ in: 'files' }))
  expect(narrow).toContain('older.py')
  expect(narrow).not.toContain('│')
  expect(narrow).not.toContain('NEWER_EDIT')
  await ui.unmount()
})
