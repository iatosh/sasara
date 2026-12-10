import { tokenize } from 'kuromojin'
import { describe, expect, it } from 'vitest'
import type { Confidence } from '../src/inference.js'
import type { Bunsetsu } from '../src/types.js'
import {
  attachmentRecords,
  boundaryErrors,
  classifyDependent,
  DEPENDENT_CLASSES,
  errorDirection,
  goldDistanceBucket,
  tallyBy,
  topBoundaryPatterns,
  type BoundaryError,
} from '../train/error-breakdown.js'

/**
 * Tokenizes the whole sentence (so each token gets the POS it has in context) and groups the
 * tokens into the given parts, so the bunsetsu boundaries are the test's, not the chunker's.
 */
async function bunsetsuOf(
  parts: readonly string[],
  heads?: ReadonlyArray<number | null>,
): Promise<Bunsetsu[]> {
  const tokens = [...(await tokenize(parts.join('')))]
  let start = 0
  return parts.map((surface, index) => {
    const end = start + surface.length
    const own = tokens.filter((t) => t.word_position - 1 >= start && t.word_position - 1 < end)
    if (own.map((t) => t.surface_form).join('') !== surface) {
      throw new Error(`"${surface}" does not fall on token boundaries`)
    }
    start = end
    return { index, tokens: own, surface, head: heads?.[index] ?? null }
  })
}

async function classOf(parts: readonly string[], index = 0): Promise<string> {
  return classifyDependent(await bunsetsuOf(parts), index)
}

describe('classifyDependent', () => {
  it('splits case particles by surface', async () => {
    expect(await classOf(['猫が', '走る'])).toBe('case particle が')
    expect(await classOf(['魚を', '食べる'])).toBe('case particle を')
    expect(await classOf(['東京から', '来る'])).toBe('case particle から')
  })

  it('puts a case particle outside the listed surfaces into its own row', async () => {
    expect(await classOf(['問題について', '話す'])).toBe('case particle (other)')
  })

  it('splits topic particles by surface', async () => {
    expect(await classOf(['私は', '走る'])).toBe('topic particle は')
    expect(await classOf(['私も', '走る'])).toBe('topic particle も')
  })

  it('ignores trailing symbols when it looks for the last token', async () => {
    expect(await classOf(['私は、', '走る'])).toBe('topic particle は')
  })

  it('recognizes the adnominal の', async () => {
    expect(await classOf(['猫の', '目'])).toBe('の (adnominal)')
  })

  it('calls a predicate in its base form or with た an adnominal clause before a noun', async () => {
    expect(await classOf(['走る', '人が', 'いる'])).toBe('adnominal clause')
    expect(await classOf(['食べた', '魚は', '大きい'])).toBe('adnominal clause')
    expect(await classOf(['美しい', '花が', '咲く'])).toBe('adnominal clause')
  })

  it('does not call it an adnominal clause when the next bunsetsu is not headed by a noun', async () => {
    expect(await classOf(['走ると', '疲れる'])).not.toBe('adnominal clause')
    expect(await classOf(['食べた', 'すぐ', '寝る'])).toBe('other')
  })

  it('recognizes the renyō form and the particle て or で after a predicate', async () => {
    expect(await classOf(['本を', '読み、', '寝る'], 1)).toBe('renyō form')
    expect(await classOf(['食べて', '寝る'])).toBe('renyō form')
    expect(await classOf(['読んで', '寝る'])).toBe('renyō form')
    expect(await classOf(['美しく', '咲く'])).toBe('renyō form')
  })

  it('recognizes parallel particles and a comma directly after a noun', async () => {
    expect(await classOf(['犬や', '猫が', 'いる'])).toBe('parallel')
    expect(await classOf(['犬、', '猫が', 'いる'])).toBe('parallel')
  })

  it('keeps the case particle と in the case class, which is tried first', async () => {
    expect(await classOf(['友達と', '遊ぶ'])).toBe('case particle と')
  })

  it('falls back to other', async () => {
    expect(await classOf(['とても', '速い'])).toBe('other')
    expect(await classOf(['この', '本'])).toBe('other')
  })
})

describe('goldDistanceBucket', () => {
  it('buckets the distance as 1, 2, 3 to 5, 6 or more', () => {
    expect([1, 2, 3, 5, 6, 20].map(goldDistanceBucket)).toEqual(['1', '2', '3-5', '3-5', '6+', '6+'])
  })

  it('keeps a gold head to the left apart', () => {
    expect(goldDistanceBucket(-2)).toBe('leftward')
  })
})

describe('errorDirection', () => {
  it('says whether the predicted head is nearer or farther than gold', () => {
    expect(errorDirection(0, 1, 3)).toBe('nearer')
    expect(errorDirection(0, 5, 3)).toBe('farther')
  })

  it('does not compare when gold is to the left or nothing was predicted', () => {
    expect(errorDirection(2, 3, 0)).toBe('not comparable')
    expect(errorDirection(2, null, 0)).toBe('not comparable')
  })
})

describe('attachmentRecords', () => {
  const confidence = (forced: boolean): Confidence => ({ score: 1, probability: 0.9, forced })

  it('makes one record per non-root bunsetsu, so the class counts add up to that number', async () => {
    // 私は -> 読んだ, 昨日 -> 買った, 買った -> 本を, 本を -> 読んだ
    const gold = await bunsetsuOf(['私は', '昨日', '買った', '本を', '読んだ。'], [4, 2, 3, 4, null])
    const predicted = gold.map((b, i) => ({
      ...b,
      head: [4, 4, 3, 4, null][i] ?? null,
      confidence: [confidence(true), confidence(true), confidence(false), confidence(true), null][i],
    }))

    const records = attachmentRecords(gold, predicted)

    expect(records).toHaveLength(4)
    expect(records.map((r) => r.dependentClass)).toEqual([
      'topic particle は',
      'other',
      'adnominal clause',
      'case particle を',
    ])
    expect(records.map((r) => r.correct)).toEqual([true, false, true, true])
    expect(records.map((r) => r.distance)).toEqual(['3-5', '1', '1', '1'])
    expect(records.map((r) => r.decision)).toEqual(['forced', 'forced', 'classifier', 'forced'])
    expect(records[1]?.direction).toBe('farther')
    expect(records[0]?.direction).toBeUndefined()

    const byClass = tallyBy(records, DEPENDENT_CLASSES, (r) => r.dependentClass)
    const counted = [...byClass.values()].reduce((sum, t) => sum + t.count, 0)
    expect(counted).toBe(gold.filter((b) => b.head !== null).length)
    expect(byClass.get('other')).toEqual({ count: 1, errors: 1 })
    expect(byClass.get('case particle が')).toEqual({ count: 0, errors: 0 })
  })

  it('counts a non-root bunsetsu the decoder left without a head as an error', async () => {
    // the gold root is not the last bunsetsu, so the last one has a head to the left
    const gold = await bunsetsuOf(['走る', '猫が'], [null, 0])
    const predicted = [
      { ...gold[0]!, head: 1, confidence: confidence(true) },
      { ...gold[1]!, head: null, confidence: null },
    ]

    expect(attachmentRecords(gold, predicted)).toEqual([
      {
        dependentClass: 'case particle が',
        tailPos: '助詞-格助詞',
        distance: 'leftward',
        decision: 'none (sentence-final)',
        correct: false,
        direction: 'not comparable',
      },
    ])
  })
})

describe('boundaryErrors', () => {
  it('reports an extra boundary with the POS on each side and the gold bunsetsu it splits', async () => {
    const tokens = [...(await tokenize('勉強する'))] // 勉強 / する
    expect(boundaryErrors(tokens, [1, 1], [2])).toEqual([
      { kind: 'extra', pattern: '名詞-サ変接続 / 動詞-自立', example: '勉強|する' },
    ])
  })

  it('reports a missing boundary with the predicted bunsetsu it should split', async () => {
    const tokens = [...(await tokenize('猫の目が光る'))] // 猫 / の / 目 / が / 光る
    expect(boundaryErrors(tokens, [4, 1], [2, 2, 1])).toEqual([
      { kind: 'missing', pattern: '助詞-連体化 / 名詞-一般', example: '猫の|目が' },
    ])
  })

  it('reports nothing when the boundaries agree', async () => {
    const tokens = [...(await tokenize('猫の目が光る'))]
    expect(boundaryErrors(tokens, [2, 2, 1], [2, 2, 1])).toEqual([])
  })
})

describe('topBoundaryPatterns', () => {
  const error = (kind: BoundaryError['kind'], pattern: string, example: string): BoundaryError => ({
    kind,
    pattern,
    example,
  })

  it('ranks the patterns of one kind by count and keeps distinct examples', () => {
    const errors = [
      error('extra', 'A / B', 'a|b'),
      error('extra', 'C / D', 'c|d'),
      error('extra', 'C / D', 'c|d'),
      error('extra', 'C / D', 'c|e'),
      error('extra', 'C / D', 'c|f'),
      error('extra', 'C / D', 'c|g'),
      error('missing', 'E / F', 'e|f'),
    ]

    expect(topBoundaryPatterns(errors, 'extra')).toEqual([
      { pattern: 'C / D', count: 5, examples: ['c|d', 'c|e', 'c|f'] },
      { pattern: 'A / B', count: 1, examples: ['a|b'] },
    ])
    expect(topBoundaryPatterns(errors, 'extra', 1)).toHaveLength(1)
    expect(topBoundaryPatterns(errors, 'missing')).toEqual([
      { pattern: 'E / F', count: 1, examples: ['e|f'] },
    ])
  })
})
