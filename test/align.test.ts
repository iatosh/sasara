import { describe, expect, it } from 'vitest'
import { alignAll, alignSentence } from '../train/align.js'
import type { GoldSentence } from '../train/gold.js'

describe('alignSentence', () => {
  it('keeps a sentence whose gold boundaries coincide with kuromoji morpheme boundaries', async () => {
    const gold: GoldSentence = {
      text: '猫が寝る。',
      bunsetsu: [
        { start: 0, end: 2, head: 1 },
        { start: 2, end: 5, head: null },
      ],
    }

    const aligned = await alignSentence(gold)
    expect(aligned).not.toBeNull()
    expect(aligned?.bunsetsu.map((b) => b.tokens.map((t) => t.surface_form).join(''))).toEqual([
      '猫が',
      '寝る。',
    ])
    expect(aligned?.bunsetsu.map((b) => b.head)).toEqual([1, null])
  })

  it('discards a sentence whose gold boundary falls inside a kuromoji morpheme', async () => {
    const gold: GoldSentence = {
      text: '花子が読む。',
      // start:1 lands inside the 2-char morpheme "花子" (0-2), not on a boundary
      bunsetsu: [
        { start: 0, end: 1, head: 1 },
        { start: 1, end: 6, head: null },
      ],
    }

    const aligned = await alignSentence(gold)
    expect(aligned).toBeNull()
  })
})

describe('alignAll', () => {
  it('reports total and discarded counts', async () => {
    const good: GoldSentence = {
      text: '猫が寝る。',
      bunsetsu: [
        { start: 0, end: 2, head: 1 },
        { start: 2, end: 5, head: null },
      ],
    }
    const bad: GoldSentence = {
      text: '花子が読む。',
      bunsetsu: [
        { start: 0, end: 1, head: 1 },
        { start: 1, end: 6, head: null },
      ],
    }

    const result = await alignAll([good, bad, good])
    expect(result.total).toBe(3)
    expect(result.discarded).toBe(1)
    expect(result.sentences).toHaveLength(2)
  })
})
