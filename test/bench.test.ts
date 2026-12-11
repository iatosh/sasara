import { describe, expect, it } from 'vitest'
import { type BenchResult, formatMarkdown } from '../train/bench.js'

const result: BenchResult = {
  datasets: [
    {
      name: 'GSD test',
      file: 'ja_gsd-ud-test.conllu',
      sentences: 542,
      totalSentences: 543,
      uas: 0.8331,
      boundary: { precision: 0.8471, recall: 0.8974, f1: 0.8715 },
      endToEnd: { sentences: 542, precision: 0.4178, recall: 0.4395, f1: 0.4283 },
    },
  ],
  model: { bytes: 560048, gzipBytes: 201234 },
  speed: { dataset: 'GSD test', runs: 10, parseOnly: 45750.4, endToEnd: 9951.2 },
  environment: { node: 'v26.0.0', cpu: 'Apple M5 Pro' },
}

describe('formatMarkdown', () => {
  it('prints one row per dataset, the model size, the speed, and the machine', () => {
    const lines = formatMarkdown(result).split('\n')

    expect(lines).toContain(
      '| GSD test | 542 / 543 | 83.31 | 84.71 | 89.74 | 87.15 | 41.78 | 43.95 | 42.83 |',
    )
    expect(lines).toContain('| 560,048 B | 201,234 B | 45,750 sent/s | 9,951 sent/s |')
    expect(lines).toContain(
      'Speed is the mean of 10 runs on GSD test. Machine: Apple M5 Pro, Node.js v26.0.0.',
    )
  })

  it('shows a zero difference in every cell when compared with itself', () => {
    const lines = formatMarkdown(result, result).split('\n')

    expect(lines).toContain(
      '| GSD test | 542 / 543 | 83.31 (±0.00) | 84.71 (±0.00) | 89.74 (±0.00) | 87.15 (±0.00) | 41.78 (±0.00) | 43.95 (±0.00) | 42.83 (±0.00) |',
    )
    expect(lines).toContain(
      '| 560,048 B (±0) | 201,234 B (±0) | 45,750 sent/s (±0.0%) | 9,951 sent/s (±0.0%) |',
    )
  })

  it('shows signed differences from the baseline', () => {
    const baseline: BenchResult = {
      ...result,
      datasets: [
        {
          ...result.datasets[0]!,
          uas: 0.82,
          endToEnd: { sentences: 542, precision: 0.4178, recall: 0.4395, f1: 0.45 },
        },
      ],
      model: { bytes: 550000, gzipBytes: 201300 },
      speed: { dataset: 'GSD test', runs: 10, parseOnly: 50000, endToEnd: 9951.2 },
    }

    const lines = formatMarkdown(result, baseline).split('\n')

    expect(lines).toContain(
      '| GSD test | 542 / 543 | 83.31 (+1.31) | 84.71 (±0.00) | 89.74 (±0.00) | 87.15 (±0.00) | 41.78 (±0.00) | 43.95 (±0.00) | 42.83 (-2.17) |',
    )
    expect(lines).toContain(
      '| 560,048 B (+10,048) | 201,234 B (-66) | 45,750 sent/s (-8.5%) | 9,951 sent/s (±0.0%) |',
    )
  })

  it('leaves speed differences out when the baseline was measured on another machine', () => {
    const baseline: BenchResult = {
      ...result,
      environment: { node: 'v26.0.0', cpu: 'Some Other CPU' },
    }

    const text = formatMarkdown(result, baseline)

    expect(text.split('\n')).toContain(
      '| 560,048 B (±0) | 201,234 B (±0) | 45,750 sent/s | 9,951 sent/s |',
    )
    expect(text).toContain('Some Other CPU')
  })

  it('names the sentence counts as used and in the file', () => {
    expect(formatMarkdown(result).split('\n')[0]).toContain('| Sentences (used / in file) |')
  })

  it('shows no difference for a dataset the baseline does not have', () => {
    const baseline: BenchResult = { ...result, datasets: [] }

    expect(formatMarkdown(result, baseline).split('\n')).toContain(
      '| GSD test | 542 / 543 | 83.31 | 84.71 | 89.74 | 87.15 | 41.78 | 43.95 | 42.83 |',
    )
  })
})
