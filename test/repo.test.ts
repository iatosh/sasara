import { execFileSync } from 'node:child_process'
import { describe, expect, it } from 'vitest'

describe('repository', () => {
  it('tracks nothing under train/data and no corpus file', () => {
    const tracked = execFileSync('git', ['ls-files', '--', 'train/data', '*.conllu'], {
      encoding: 'utf-8',
    })

    expect(
      tracked,
      'corpora stay in train/data, which git ignores; run `git rm --cached` on these paths',
    ).toBe('')
  })
})
