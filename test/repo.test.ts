import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { describe, expect, it } from 'vitest'

function tracked(...paths: string[]): string {
  return execFileSync('git', ['ls-files', '--', ...paths], { encoding: 'utf-8' })
}

describe('repository', () => {
  it('tracks nothing under train/data and no corpus file', () => {
    expect(
      tracked('train/data', '*.conllu'),
      'corpora stay in train/data, which git ignores; run `git rm --cached` on these paths',
    ).toBe('')
  })

  it('tracks no .env file', () => {
    expect(
      tracked('.env', '.env.*', '**/.env', '**/.env.*'),
      'secrets stay out of git; run `git rm --cached` on these paths and rotate what they held',
    ).toBe('')
  })

  it('has a bench/baseline.json measured on the current model/model.json', () => {
    const baseline = JSON.parse(readFileSync('bench/baseline.json', 'utf-8')) as {
      model: { bytes: number }
    }

    expect(
      baseline.model.bytes,
      'model/model.json changed without bench/baseline.json; run `npm run --silent bench -- --json > bench/baseline.json`',
    ).toBe(statSync('model/model.json').size)
  })
})
