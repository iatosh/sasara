import { describe, expect, it } from 'vitest'
import { deriveOracleExamples } from '../train/train.js'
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
