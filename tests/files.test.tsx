import { expect, test } from 'claude-code/testing'

import { buildFiles, commentText, editDiff, emptySnap, netOf, parseNameStatus, parseNumstat, quoteLines, textDiff } from '../hooks/files'

const paneProps = { title: 'Agent flow', isFocused: false, bodyColumns: 100, placement: 'dock', scroll: { offset: 0, bodyRows: 40 }, view: {} } as never
const textOf = (n: unknown): string =>
  typeof n === 'string' ? n : Array.isArray(n) ? n.map(textOf).join('') : n && typeof n === 'object' ? textOf((n as { children?: unknown }).children ?? '') : ''

const BEFORE = ['import os', '', 'class Settings:', '    port: int = 8030', '    host: str = "0.0.0.0"', '    timeout_s: float = 30.0', ''].join('\n')

test('an Edit becomes a hunk with real line numbers and honest counts', () => {
  const c = editDiff(BEFORE, '    port: int = 8030\n    host: str = "0.0.0.0"', '    port: int = 8038\n    host: str = Field(default="0.0.0.0")\n    base_url: str = "http://x"', false)
  expect(c.add).toBe(3)
  expect(c.del).toBe(2)
  expect(c.diff).toContain('@@ -1,6 +1,7 @@')
  expect(c.diff).toContain('-    port: int = 8030')
  expect(c.diff).toContain('+    port: int = 8038')
  expect(quoteLines(c.diff, 4, 4)).toEqual(['-    port: int = 8030', '+    port: int = 8038'])
  const w = textDiff('', 'a\nb\nc')
  expect(w.add).toBe(3)
  expect(w.del).toBe(0)
  expect(w.diff).toContain('@@ -1,0 +1,3 @@')
  // a file written three times over counts once, against how it began
  expect(netOf('', 'a\nb\nc\n')).toEqual({ add: 3, del: 0 })
  expect(netOf('a\nb\n', 'a\nc\n')).toEqual({ add: 1, del: 1 })
})

test('git output parses, the whole working tree lists, the comment quotes the line', () => {
  const num = parseNumstat('12\t9\tbackend/config.py\n3\t0\tdocs/{old => new}/a.md\n-\t-\timg.png\n')
  expect(num['backend/config.py']).toEqual({ add: 12, del: 9 })
  expect(num['docs/new/a.md']).toEqual({ add: 3, del: 0 })
  expect(num['img.png']).toEqual({ add: 0, del: 0 })
  expect(parseNameStatus('M\tbackend/config.py\nA\tnew.py\nR100\told.md\tnew.md\nD\tgone.md\n')).toEqual({ 'backend/config.py': 'M', 'new.py': 'A', 'new.md': 'R', 'gone.md': 'D' })
  const now = { ...emptySnap(), root: '/r', at: 2, files: { 'old.py': { add: 5, del: 1, status: 'M' as const }, 'new.py': { add: 40, del: 0, status: 'A' as const }, 'cfg.py': { add: 2, del: 2, status: 'M' as const } }, untracked: { 'tmp/x.txt': 3, 'fresh.md': 7 } }
  const edits = { '/r/cfg.py': [{ id: 'e1', at: 5, tool: 'Edit', add: 2, del: 2, why: 'moving the port', task: 1, diff: '@@ -1,1 +1,1 @@\n-a\n+b' }], '/Users/me/notes.md': [{ id: 'e2', at: 9, tool: 'Write', add: 4, del: 0, why: '', task: 1, diff: '' }] }
  const list = buildFiles(edits, now)
  // this session's files first, newest first; the branch's other changes by path
  expect(list.map(f => f.rel)).toEqual(['~/notes.md', 'cfg.py', 'fresh.md', 'new.py', 'old.py', 'tmp/x.txt'])
  expect(list.filter(f => f.touched).map(f => f.rel)).toEqual(['~/notes.md', 'cfg.py'])
  const notes = list[0]!
  expect(notes.inGit).toBe(false)
  expect(notes.status).toBe('new')
  const cfg = list[1]!
  expect(cfg.edits).toHaveLength(1)
  expect(cfg.status).toBe('mod')
  expect(list.find(f => f.rel === 'old.py')?.status).toBe('mod')
  expect(commentText(cfg, cfg.edits[0]!.diff, '1: this constant should come from env')).toBe('About line `cfg.py:1`:\n```diff\n-a\n+b\n```\nthis constant should come from env')
  expect(commentText(cfg, cfg.edits[0]!.diff, 'look at this overall')).toContain('About the change in `cfg.py`:')
})

test('the files tab lists an edited file, opens its diff, and a comment lands in the prompt box', async ($, on) => {
  on('tool.call', () => ({ result: 'ok' }) as never)
  on('process.run', () => ({ value: { exitCode: 128, stdout: '', stderr: 'not a git repository' } }) as never)
  const filled: string[] = []
  on('prompt.fill', (_$, e) => {
    filled.push(e.text)
    return { isFilled: true, text: e.text, cursor: e.text.length } as never
  })
  await $.tool.call({ tool: 'Edit', file_path: '/tmp/none/config.py', old_string: 'port = 8030', new_string: 'port = 8038', tool_use_id: 'f1' } as never)
  const ui = await $.ui.mount({ plugin: 'agent-flow', surface: 'terminal', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 110, rows: 40 } as never })
  await ui.resize({ columns: 100, rows: 40, in: 'jar' })
  await ui.post({ tab: 'files' }, { in: 'jar' })
  await ui.redraw()
  await ui.resize({ columns: 100, rows: 40, in: 'files' })
  const list = textOf(await ui.drawn({ in: 'files' }))
  expect(list).toContain('1 file')
  expect(list).toContain('config.py')
  expect(list).toContain('outside git')
  await ui.post({ open: '/tmp/none/config.py' }, { in: 'files' })
  await ui.redraw()
  const screen = textOf(await ui.drawn({ in: 'files' }))
  expect(screen).toContain('config.py')
  expect(screen).toContain('port = 8030')
  expect(screen).toContain('port = 8038')
  await ui.post({ line: 1 }, { in: 'files' })
  await ui.redraw()
  expect(textOf(await ui.drawn({ in: 'files' }))).toContain('Line 1 selected')
  expect((await ui.find({ type: 'Input', key: 'comment' }))?.props.value).toBe('1: ')
  await ui.input({ key: 'comment', text: '1: move this to config' })
  await ui.redraw()
  expect(filled).toHaveLength(1)
  expect(filled[0]).toContain('About line `')
  expect(filled[0]).toContain('+port = 8038')
  expect(filled[0]).toContain('move this to config')
  expect(textOf(await ui.drawn({ in: 'files' }))).toContain('Added to the chat box')
  await ui.post({ tab: 'flow' }, { in: 'files' })
  await ui.redraw()
  expect(textOf(await ui.drawn({ in: 'jar' }))).toContain('Files 1')
  await ui.unmount()
})

test('a Bash call that changes files shows up through git, with the delta as its edit', async ($, on) => {
  on('tool.call', () => ({ result: 'ok' }) as never)
  let round = 0
  on('process.run', (_$, e) => {
    const cmd = e.argv.join(' ')
    const out = (stdout: string, exitCode = 0) => ({ value: { exitCode, stdout, stderr: '' } }) as never
    if (cmd.startsWith('git rev-parse')) return out('/repo\nmain\n')
    if (cmd.startsWith('git diff --numstat')) return out(round === 0 ? '' : '4\t1\tsrc/app.py\n')
    if (cmd.startsWith('git diff --name-status')) return out(round === 0 ? '' : 'M\tsrc/app.py\n')
    if (cmd.startsWith('git ls-files')) return out('')
    if (cmd.startsWith('git diff HEAD')) return out('diff --git a/src/app.py b/src/app.py\n--- a/src/app.py\n+++ b/src/app.py\n@@ -1,2 +1,5 @@\n-x = 1\n+x = 2\n+y = 3\n+z = 4\n+w = 5\n ok\n')
    return out('', 1)
  })
  await $.tool.call({ tool: 'Bash', command: 'true', description: 'warm-up', tool_use_id: 'b0' } as never)
  round = 1
  await $.tool.call({ tool: 'Bash', command: "sed -i '' s/1/2/ src/app.py", description: 'bump the version', tool_use_id: 'b1' } as never)
  const ui = await $.ui.mount({ plugin: 'agent-flow', surface: 'terminal', component: 'Pane', requestId: 'agent-flow', props: paneProps, viewport: { columns: 110, rows: 40 } as never })
  await ui.resize({ columns: 100, rows: 40, in: 'jar' })
  await ui.post({ tab: 'files' }, { in: 'jar' })
  await ui.redraw()
  await ui.resize({ columns: 100, rows: 40, in: 'files' })
  const list = textOf(await ui.drawn({ in: 'files' }))
  expect(list).toContain('1 file')
  expect(list).toContain('app.py')
  expect(list).toContain('app.py')
  await ui.post({ open: '/repo/src/app.py' }, { in: 'files' })
  await ui.redraw()
  await ui.redraw()
  const screen = textOf(await ui.drawn({ in: 'files' }))
  expect(screen).toContain('Bash')
  expect(screen).toContain('bump the version')
  expect(screen).toContain('y = 3')
  expect(screen).toContain('x = 1')
  expect(screen).not.toContain('diff --git')
  await ui.unmount()
})
