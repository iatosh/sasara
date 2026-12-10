import { describe, expect, it } from 'vitest'
import {
  choosePruneThreshold,
  deriveOracleExamples,
  mulberry32,
  shuffle,
} from '../train/train.js'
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
    // bunsetsu 1 depends "backward" on bunsetsu 0 - not reachable by the
    // forward-only shift-reduce process, so the reconstructed tree must
    // disagree with gold and consistent must be false.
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
