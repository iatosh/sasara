import { describe, expect, it } from 'vitest'
import { decodeRanking, validateParse } from '../src/parser.js'
import type { Bunsetsu, KuromojiToken } from '../src/types.js'

function asBunsetsu(heads: Array<number | null>): Bunsetsu[] {
  return heads.map((head, index) => ({ index, tokens: [] as KuromojiToken[], surface: '', head }))
}

describe('decodeRanking', () => {
  it('attaches every bunsetsu to the next one when the nearest candidate always wins', () => {
    const heads = decodeRanking(4, (dep, cand) => -(cand - dep))
    expect(heads).toEqual([1, 2, 3, null])
  })

  it('attaches every bunsetsu to the root when the farthest candidate always wins', () => {
    const heads = decodeRanking(4, (dep, cand) => cand - dep)
    expect(heads).toEqual([3, 3, 3, null])
  })

  it('offers only candidates that no existing dependency would cross', () => {
    // 5 bunsetsu. 3->4 (only choice), 2->4, 1->2. For dep 0 the chain from 1 is 1, 2, 4:
    // bunsetsu 3 lies under the arc 2->4 and must never be scored.
    const want: Record<number, number> = { 2: 4, 1: 2, 0: 4 }
    const offered: number[] = []
    const heads = decodeRanking(5, (dep, cand) => {
      if (dep === 0) offered.push(cand)
      return want[dep] === cand ? 1 : 0
    })
    expect(offered).toEqual([1, 2, 4])
    expect(heads).toEqual([4, 2, 4, 4, null])
  })

  it('reports the margin between the best and the second-best candidate', () => {
    const margins: number[] = []
    decodeRanking(
      3,
      (_dep, cand) => (cand === 2 ? 5 : 3),
      (dep, _head, margin) => {
        margins[dep] = margin
      },
    )
    // dep 1 has one candidate only: nothing to compare with
    expect(margins[1]).toBe(Number.POSITIVE_INFINITY)
    expect(margins[0]).toBe(2)
  })

  it('takes the nearer candidate on a tie', () => {
    expect(decodeRanking(3, () => 0)).toEqual([1, 2, null])
  })

  it('always yields a tree that passes validateParse, whatever the scores', () => {
    let seed = 7
    const rand = (): number => {
      seed = (seed * 1103515245 + 12345) & 0x7fffffff
      return seed / 0x7fffffff
    }
    for (let trial = 0; trial < 200; trial++) {
      const n = 1 + Math.floor(rand() * 12)
      const heads = decodeRanking(n, () => rand())
      expect(validateParse(asBunsetsu(heads))).toBe(true)
    }
  })

  it('handles a single bunsetsu and an empty sentence', () => {
    expect(decodeRanking(1, () => 0)).toEqual([null])
    expect(decodeRanking(0, () => 0)).toEqual([])
  })
})
