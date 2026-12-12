import { describe, expect, it } from 'vitest'
import { alignAll, alignSentence, mergeAtTokenBoundaries } from '../train/align.js'
import type { GoldSentence } from '../train/gold.js'

const surfaces = (aligned: Awaited<ReturnType<typeof alignSentence>>): string[] | undefined =>
  aligned?.bunsetsu.map((b) => b.tokens.map((t) => t.surface_form).join(''))

describe('alignSentence', () => {
  it('keeps a sentence whose gold boundaries coincide with kuromoji morpheme boundaries', async () => {
    const gold: GoldSentence = {
      text: '猫が寝る。',
      bunsetsu: [
        { start: 0, end: 2, head: 1, type: 'D' },
        { start: 2, end: 5, head: null, type: 'D' },
      ],
    }

    const aligned = await alignSentence(gold)
    expect(surfaces(aligned)).toEqual(['猫が', '寝る。'])
    expect(aligned?.bunsetsu.map((b) => b.head)).toEqual([1, null])
    expect(aligned?.merged).toBe(0)
    expect(aligned?.text).toBe('猫が寝る。')
  })

  it('merges the two bunsetsu separated by a gold boundary inside a kuromoji morpheme', async () => {
    const gold: GoldSentence = {
      text: '今日花子が本を読む。',
      // the boundary at 3 lies inside the 2-char morpheme "花子" (2-4)
      bunsetsu: [
        { start: 0, end: 2, head: 1, type: 'D' }, // 今日 -> 花
        { start: 2, end: 3, head: 4, type: 'D' }, // 花 -> 読む。
        { start: 3, end: 5, head: 3, type: 'P' }, // 子が -> 本を
        { start: 5, end: 7, head: 4, type: 'D' }, // 本を -> 読む。
        { start: 7, end: 10, head: null, type: 'D' },
      ],
    }

    const aligned = await alignSentence(gold)
    expect(surfaces(aligned)).toEqual(['今日', '花子が', '本を', '読む。'])
    // the merged bunsetsu takes the head and type of its later part; other heads are renumbered
    expect(aligned?.bunsetsu.map((b) => b.head)).toEqual([1, 2, 3, null])
    expect(aligned?.bunsetsu.map((b) => b.type)).toEqual(['D', 'P', 'D', 'D'])
    expect(aligned?.merged).toBe(1)
  })
})

describe('mergeAtTokenBoundaries', () => {
  it('merges up to the next boundary that fits when several boundaries fall inside one token', () => {
    const merged = mergeAtTokenBoundaries(
      [
        { start: 0, end: 1, head: 3, type: 'D' },
        { start: 1, end: 2, head: 3, type: 'D' },
        { start: 2, end: 4, head: 3, type: 'D' },
        { start: 4, end: 6, head: null, type: 'D' },
      ],
      new Set([0, 3, 4, 6]),
    )
    expect(merged).toEqual([
      { start: 0, end: 4, head: 1, type: 'D' },
      { start: 4, end: 6, head: null, type: 'D' },
    ])
  })

  it('takes the head that leaves the merged bunsetsu when the later part depends on the earlier one', () => {
    const merged = mergeAtTokenBoundaries(
      [
        { start: 0, end: 1, head: 2, type: 'D' },
        { start: 1, end: 3, head: 0, type: 'D' },
        { start: 3, end: 5, head: null, type: 'D' },
      ],
      new Set([0, 3, 5]),
    )
    expect(merged).toEqual([
      { start: 0, end: 3, head: 1, type: 'D' },
      { start: 3, end: 5, head: null, type: 'D' },
    ])
  })

  it('returns null when the text ends inside a token', () => {
    const merged = mergeAtTokenBoundaries(
      [{ start: 0, end: 2, head: null, type: 'D' }],
      new Set([0, 3]),
    )
    expect(merged).toBeNull()
  })
})

describe('alignAll', () => {
  it('reports sentence and merged-bunsetsu counts', async () => {
    const good: GoldSentence = {
      text: '猫が寝る。',
      bunsetsu: [
        { start: 0, end: 2, head: 1, type: 'D' },
        { start: 2, end: 5, head: null, type: 'D' },
      ],
    }
    const misaligned: GoldSentence = {
      text: '花子が読む。',
      // start:1 lands inside the 2-char morpheme "花子" (0-2), not on a boundary
      bunsetsu: [
        { start: 0, end: 1, head: 1, type: 'D' },
        { start: 1, end: 6, head: null, type: 'D' },
      ],
    }

    const result = await alignAll([good, misaligned, good])
    expect(result.total).toBe(3)
    expect(result.discarded).toBe(0)
    expect(result.sentences).toHaveLength(3)
    expect(result.bunsetsu).toBe(6)
    expect(result.merged).toBe(1)
    expect(result.mergedSentences).toBe(1)
  })
})
