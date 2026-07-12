import { describe, expect, it } from 'vitest'
import { auroc } from '../train/metrics.js'

describe('auroc', () => {
  it('is 1 for perfect separation (positives strictly higher)', () => {
    const items = [
      { score: 1, positive: false },
      { score: 2, positive: false },
      { score: 3, positive: true },
      { score: 4, positive: true },
    ]
    expect(auroc(items)).toBe(1)
  })

  it('is 0 for perfectly reversed separation', () => {
    const items = [
      { score: 1, positive: true },
      { score: 2, positive: true },
      { score: 3, positive: false },
      { score: 4, positive: false },
    ]
    expect(auroc(items)).toBe(0)
  })

  it('is 0.5 when scores carry no signal (all tied)', () => {
    const items = [
      { score: 5, positive: true },
      { score: 5, positive: false },
      { score: 5, positive: true },
      { score: 5, positive: false },
    ]
    expect(auroc(items)).toBe(0.5)
  })

  it('is NaN when one class is empty', () => {
    expect(auroc([{ score: 1, positive: true }])).toBeNaN()
  })
})
