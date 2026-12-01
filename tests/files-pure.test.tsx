import { expect, test } from 'claude-code/testing'

import { commentText, diffText, hasBody, parseNameStatus, parseNumstat, quoteLines, unquotePath } from '../hooks/files'
import type { FileChange } from '../types'

const file = { rel: 'a.ts' } as FileChange

test('git paths with non-ASCII bytes or escapes come back as the real name', () => {
  expect(unquotePath('"\\305\\237 dosya.ts"')).toBe('ş dosya.ts')
  expect(unquotePath('"a\\tb\\"c\\\\d.ts"')).toBe('a\tb"c\\d.ts')
  expect(unquotePath('plain/path.ts')).toBe('plain/path.ts')
  expect(parseNumstat('2\t1\t"src/\\305\\237 dosya.ts"\n')).toEqual({ 'src/ş dosya.ts': { add: 2, del: 1 } })
  expect(parseNameStatus('M\t"\\305\\237 dosya.ts"\nR100\t"old \\303\\274.ts"\t"new \\303\\274.ts"\n')).toEqual({ 'ş dosya.ts': 'M', 'new ü.ts': 'R' })
})

test('renames into or out of a directory give one clean path', () => {
  expect(parseNumstat('1\t0\tsrc/{ => sub}/f.ts\n')).toEqual({ 'src/sub/f.ts': { add: 1, del: 0 } })
  expect(parseNumstat('1\t0\tsrc/{old => }/f.ts\n')).toEqual({ 'src/f.ts': { add: 1, del: 0 } })
  expect(parseNumstat('1\t0\ta.ts => b.ts\n')).toEqual({ 'b.ts': { add: 1, del: 0 } })
})

test('a line reference needs its colon followed by a space; times and reversed ranges behave', () => {
  const diff = '@@ -10,3 +10,3 @@\n a\n-b\n+c\n d'
  expect(commentText(file, diff, '15-12: x')).toContain('About line `a.ts:12-15`')
  expect(commentText(file, diff, '12-10: x')).toContain('`a.ts:10-12`')
  expect(commentText(file, diff, '10:30 meeting')).toContain('About the change in `a.ts`')
  expect(commentText(file, diff, '10:30 meeting')).toContain('10:30 meeting')
  expect(commentText(file, diff, '11: why')).toContain('About line `a.ts:11`')
  expect(hasBody('12: ')).toBe(false)
  expect(hasBody('12-14:')).toBe(false)
  expect(hasBody('12: ok')).toBe(true)
  expect(hasBody('10:30 meeting')).toBe(true)
})

test('"\\ No newline at end of file" has no line number and shifts nothing', () => {
  const diff = '@@ -1,2 +1,2 @@\n-a\n\\ No newline at end of file\n+b\n\\ No newline at end of file\n c'
  expect(quoteLines(diff, 1, 1)).toEqual(['-a', '+b'])
  expect(quoteLines(diff, 2, 2)).toEqual([' c'])
})

test('a quoted diff holding triple backticks gets a longer fence; cut diffs say how much', () => {
  const diff = '@@ -1,1 +1,1 @@\n-x\n+```js'
  const text = commentText(file, diff, '1: fence')
  expect(text).toContain('````diff')
  expect(text.split('\n').filter(l => l === '````')).toHaveLength(1)
  const long = Array.from({ length: 200 }, (_, i) => `+l${i}`).join('\n')
  expect(diffText(file, long)).toContain('… (+80 more lines)')
  expect(commentText(file, long, 'general note')).toContain('… (+160 more lines)')
})
