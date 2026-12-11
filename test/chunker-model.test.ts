import { tokenize } from 'kuromojin'
import { describe, expect, it } from 'vitest'
import { chunk } from '../src/chunker.js'
import { boundaryFeatures, chunkWithModel } from '../src/chunker-model.js'
import { loadParser } from '../src/inference.js'
import { LinearModel } from '../src/model.js'
import type { AlignedSentence } from '../train/align.js'
import { boundaryLabels, scoreBoundaries, trainChunker } from '../train/train-chunker.js'

async function tokens(text: string) {
  return [...(await tokenize(text))]
}

describe('boundaryFeatures', () => {
  it('describes the tokens from two before to one after, the two pairs, and the rule decision', async () => {
    // 猫 が 寝る 。
    const features = boundaryFeatures(await tokens('猫が寝る。'), 2)
    expect(features).toEqual(
      expect.arrayContaining([
        'p-2=名詞',
        's-2=猫',
        'p-1=助詞',
        'd-1=格助詞',
        's-1=が',
        'p0=動詞',
        'd0=自立',
        'c0=基本形',
        's0=寝る',
        'p1=記号',
        'pp=助詞|動詞',
        'dp=格助詞|動詞',
        'r=B',
      ]),
    )
  })

  it('marks positions outside the sentence', async () => {
    const features = boundaryFeatures(await tokens('猫が寝る。'), 1)
    expect(features).toContain('p-2=<none>')
    expect(features).toContain('r=I')
  })

  it('drops the surface feature when the filter returns null, and the rule feature on request', async () => {
    const features = boundaryFeatures(await tokens('猫が寝る。'), 2, {
      surfaceFilter: (s) => (s === '猫' ? null : s),
      ruleFeature: false,
    })
    expect(features).not.toContain('s-2=猫')
    expect(features).toContain('s-1=が')
    expect(features.some((f) => f.startsWith('r='))).toBe(false)
  })
})

describe('chunkWithModel', () => {
  it('starts a bunsetsu where the score is positive', async () => {
    const input = await tokens('太郎は花子が読んでいる本を次郎に渡した。')
    const followRules = new LinearModel({ bias: -1, weights: { 'r=B': 2 } })
    expect(chunkWithModel(input, followRules)).toEqual(chunk(input))
  })

  it('returns one bunsetsu when no score is positive, and none for no tokens', async () => {
    const never = new LinearModel({ bias: -1, weights: {} })
    const result = chunkWithModel(await tokens('猫が寝る。'), never)
    expect(result.map((b) => b.surface)).toEqual(['猫が寝る。'])
    expect(result[0]).toMatchObject({ index: 0, head: null })
    expect(chunkWithModel([], never)).toEqual([])
  })
})

describe('loadParser with chunker weights in the model', () => {
  const parserWeights = { bias: 1, weights: {} }

  it('chunks with the weights under the chunker key', async () => {
    const parser = await loadParser({
      model: { ...parserWeights, chunker: { bias: -1, weights: {} } },
    })
    expect((await parser.parse('猫が寝る。')).map((b) => b.surface)).toEqual(['猫が寝る。'])
  })

  it('chunks with the rules when the model has no chunker key, or when asked to', async () => {
    const withoutKey = await loadParser({ model: parserWeights })
    expect((await withoutKey.parse('猫が寝る。')).map((b) => b.surface)).toEqual(['猫が', '寝る。'])

    const asked = await loadParser({
      model: { ...parserWeights, chunker: { bias: -1, weights: {} } },
      chunker: 'rules',
    })
    expect((await asked.parse('猫が寝る。')).map((b) => b.surface)).toEqual(['猫が', '寝る。'])
  })
})

describe('trainChunker', () => {
  async function aligned(parts: string[]): Promise<AlignedSentence> {
    const all = await tokens(parts.join(''))
    let offset = 0
    const bunsetsu = parts.map((part) => {
      const group: typeof all = []
      let length = 0
      while (length < part.length) {
        const token = all[offset++]!
        group.push(token)
        length += token.surface_form.length
      }
      return { tokens: group, head: null, type: 'D' as const }
    })
    return { text: parts.join(''), tokens: all, bunsetsu, merged: 0 }
  }

  it('labels the first token of each gold bunsetsu', async () => {
    expect(boundaryLabels(await aligned(['猫が', '寝る。']))).toEqual([true, false, true, false])
  })

  it('learns boundaries the rules do not make', async () => {
    // Gold here splits 読んで|いる, which chunk() keeps together.
    const data = [
      await aligned(['猫が', '本を', '読んで', 'いる。']),
      await aligned(['犬が', '水を', '飲んで', 'いる。']),
    ]
    expect(scoreBoundaries(data, chunk).recall).toBeLessThan(1)

    const { data: weights } = trainChunker(data, data, { epochs: 5, seed: 1 })
    const model = new LinearModel(weights)
    expect(scoreBoundaries(data, (t) => chunkWithModel(t, model)).f1).toBe(1)
  })
})
