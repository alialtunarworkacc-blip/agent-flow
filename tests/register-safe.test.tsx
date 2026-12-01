import { expect, test } from 'claude-code/testing'

test('a failing plugin state never keeps a tool from running or loses its result', async ($, on) => {
  on('tool.call', () => ({ result: 'the real result', text: 'the real result' }) as never)
  on('process.run', () => ({ value: { exitCode: 128, stdout: '', stderr: '' } }) as never)
  let hits = 0
  on('state.set', () => {
    hits++
    throw new Error('state is down')
  })
  const ran = await $.tool.call({ tool: 'Bash', command: 'true', description: 'warm-up', tool_use_id: 'b0' } as never)
  expect(ran.text).toBe('the real result')
  const edit = await $.tool.call({ tool: 'Edit', file_path: '/tmp/none/c.py', old_string: 'a', new_string: 'b', tool_use_id: 'e0' } as never)
  expect(edit.text).toBe('the real result')
  // the stand-in really was in the way
  expect(hits).toBeGreaterThan(0)
})
