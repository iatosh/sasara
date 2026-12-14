import { describe, expect, it } from 'vitest'
import {
  choosePruneThreshold,
  deriveOracleExamples,
  mulberry32,
  shuffle,
  updateStep,
} from '../train/train.js'
import { parseConfig } from '../train/ablation-features.js'
import type { Bunsetsu, KuromojiToken } from '../src/types.js'

function fakeGold(heads: Array<number | null>): Bunsetsu[] {
  return heads.map((head, index) => ({
    index,
    tokens: [] as KuromojiToken[],
    surface: '',
    head,
  }))
}

describe('deriveOracleExamples', () => {
  it('derives a single false decision for a flat two-dependent tree (0->2, 1->2)', () => {
    const gold = fakeGold([2, 2, null])
    const { examples, consistent } = deriveOracleExamples(gold)
    expect(consistent).toBe(true)
    expect(examples).toEqual([{ depIndex: 0, headIndex: 1, label: false }])
  })

  it('derives decisions for a nested relative-clause style tree (0->1, 1->3, 2->3)', () => {
    const gold = fakeGold([1, 3, 3, null])
    const { examples, consistent } = deriveOracleExamples(gold)
    expect(consistent).toBe(true)
    expect(examples).toEqual([
      { depIndex: 0, headIndex: 1, label: true },
      { depIndex: 1, headIndex: 2, label: false },
    ])
  })

  it('flags inconsistency when gold violates right-attachment/projectivity', () => {
    const gold = fakeGold([2, 0, null])
    const { consistent } = deriveOracleExamples(gold)
    expect(consistent).toBe(false)
  })
})

describe('shuffle with a seeded rng', () => {
  it('is deterministic: same seed produces the same permutation every time', () => {
    const a = [1, 2, 3, 4, 5, 6, 7, 8]
    const b = [1, 2, 3, 4, 5, 6, 7, 8]
    shuffle(a, mulberry32(42))
    shuffle(b, mulberry32(42))
    expect(a).toEqual(b)
  })

  it('different seeds usually produce different permutations', () => {
    const a = [1, 2, 3, 4, 5, 6, 7, 8]
    const b = [1, 2, 3, 4, 5, 6, 7, 8]
    shuffle(a, mulberry32(1))
    shuffle(b, mulberry32(2))
    expect(a).not.toEqual(b)
  })
})

describe('choosePruneThreshold', () => {
  const candidates = [
    { threshold: 0, uas: 0.844, bytes: 1_200_000 },
    { threshold: 0.5, uas: 0.8424, bytes: 1_080_000 },
    { threshold: 1, uas: 0.8418, bytes: 830_000 },
    { threshold: 2, uas: 0.8402, bytes: 560_000 },
  ]

  it('takes the largest threshold whose dev UAS stays within the tolerance', () => {
    expect(choosePruneThreshold(candidates, 0.844)).toEqual(candidates[1])
  })

  it('prunes further, by as little as needed, when that model is over the size budget', () => {
    expect(choosePruneThreshold(candidates, 0.844, 1_000_000)).toEqual(candidates[2])
  })

  it('does not prune further when the model within the tolerance already fits the budget', () => {
    expect(choosePruneThreshold(candidates, 0.844, 1_100_000)).toEqual(candidates[1])
  })

  it('throws when no candidate fits the budget', () => {
    expect(() => choosePruneThreshold(candidates, 0.844, 1000)).toThrow(/budget/)
  })
})

describe('updateStep', () => {
  it('perceptron: steps by the label only when the sign is wrong, and treats a score of 0 as negative', () => {
    const rule = { kind: 'perceptron' } as const
    expect(updateStep(rule, 1, -0.5, 10)).toBe(1)
    expect(updateStep(rule, -1, 0.5, 10)).toBe(-1)
    expect(updateStep(rule, 1, 0.5, 10)).toBe(0)
    expect(updateStep(rule, -1, -0.5, 10)).toBe(0)
    expect(updateStep(rule, 1, 0, 10)).toBe(1)
    expect(updateStep(rule, -1, 0, 10)).toBe(0)
  })

  it('margin perceptron: steps by the label while the margin is below the threshold', () => {
    const rule = { kind: 'margin-perceptron', margin: 2 } as const
    expect(updateStep(rule, 1, 1.5, 10)).toBe(1)
    expect(updateStep(rule, -1, -1.5, 10)).toBe(-1)
    expect(updateStep(rule, 1, 2, 10)).toBe(0)
    expect(updateStep(rule, -1, -2.5, 10)).toBe(0)
  })

  it('PA-I: does not update when the margin is at least 1', () => {
    const rule = { kind: 'pa1', c: 1 } as const
    expect(updateStep(rule, 1, 1, 10)).toBe(0)
    expect(updateStep(rule, -1, -3, 10)).toBe(0)
  })

  it('PA-I: steps by loss / ||x||^2, which brings the margin to exactly 1', () => {
    const rule = { kind: 'pa1', c: 1 } as const
    const norm2 = 8
    for (const [y, score] of [
      [1, 0.5],
      [1, -3],
      [-1, 0.25],
      [-1, -0.5],
    ] as const) {
      const step = updateStep(rule, y, score, norm2)
      expect(step).toBeCloseTo((y * (1 - y * score)) / norm2, 12)
      expect(y * (score + step * norm2)).toBeCloseTo(1, 12)
    }
  })

  it('PA-I: caps the step at C', () => {
    const rule = { kind: 'pa1', c: 0.01 } as const
    expect(updateStep(rule, 1, -3, 8)).toBe(0.01)
    expect(updateStep(rule, -1, 3, 8)).toBe(-0.01)
    expect(updateStep(rule, 1, 0.99, 8)).toBeCloseTo(0.01 / 8, 12)
  })

  it('PA-II: steps by loss / (||x||^2 + 1 / 2C)', () => {
    const rule = { kind: 'pa2', c: 0.25 } as const
    expect(updateStep(rule, 1, -1, 8)).toBeCloseTo(2 / (8 + 2), 12)
    expect(updateStep(rule, -1, 0, 8)).toBeCloseTo(-1 / (8 + 2), 12)
    expect(updateStep(rule, 1, 1.5, 8)).toBe(0)
  })
})

describe('parseConfig (learner parts)', () => {
  it('leaves the update rule and the epochs unset by default', () => {
    const config = parseConfig('pairs+next+hash18')
    expect(config.update).toBeUndefined()
    expect(config.epochs).toBeUndefined()
    expect(config.hashBits).toBe(18)
  })

  it('reads pa<C>, pa2_<C>, margin<m>, and epochs<n>', () => {
    expect(parseConfig('pairs+pa0.001').update).toEqual({ kind: 'pa1', c: 0.001 })
    expect(parseConfig('pairs+pa1e-4').update).toEqual({ kind: 'pa1', c: 0.0001 })
    expect(parseConfig('pairs+paInf').update).toEqual({
      kind: 'pa1',
      c: Number.POSITIVE_INFINITY,
    })
    expect(parseConfig('pairs+pa2_0.01').update).toEqual({ kind: 'pa2', c: 0.01 })
    expect(parseConfig('pairs+margin50').update).toEqual({
      kind: 'margin-perceptron',
      margin: 50,
    })
    expect(parseConfig('pairs+pa0.001+epochs40').epochs).toBe(40)
  })

  it('rejects an unknown part', () => {
    expect(() => parseConfig('pairs+pax')).toThrow()
  })
})
