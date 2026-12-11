import { tokenize } from 'kuromojin'
import { describe, expect, it } from 'vitest'
import { chunk } from '../src/chunker.js'
import { extractFeatureParts, extractFeatures, pairKey, PartialTree } from '../src/features.js'
import { decodeHeads, loadParser, parseWithModel, type Confidence } from '../src/inference.js'
import {
  createModel,
  decodeHashedModel,
  encodeHashedModel,
  fnv1a,
  HashedModel,
  type HashedModelData,
  hashedModelToJSON,
  hashFeatureParts,
  LinearModel,
  pairHash,
} from '../src/model.js'
import { validateParse } from '../src/parser.js'
import type { Bunsetsu } from '../src/types.js'

async function bunsetsuOf(text: string): Promise<Bunsetsu[]> {
  return chunk([...(await tokenize(text))])
}

function randomTable(bits: number, seed: number): Int8Array {
  const table = new Int8Array(2 ** bits)
  let state = seed
  for (let i = 0; i < table.length; i++) {
    state = (Math.imul(state, 1103515245) + 12345) | 0
    table[i] = (state >> 16) % 128
  }
  return table
}

describe('fnv1a', () => {
  it('matches the published 32-bit FNV-1a test vectors', () => {
    expect(fnv1a('')).toBe(0x811c9dc5)
    expect(fnv1a('a')).toBe(0xe40c292c)
    expect(fnv1a('foobar')).toBe(0xbf9cf968)
  })
})

describe('pairHash', () => {
  it('depends on the order of the two hashes', () => {
    expect(pairHash(1, 2)).not.toBe(pairHash(2, 1))
    expect(pairHash(1, 2)).toBe(pairHash(1, 2))
  })
})

describe('LinearModel', () => {
  it('scores feature parts like the flat feature list, pairs included', async () => {
    const b = await bunsetsuOf('太郎は本を読んだ。')
    const tree = new PartialTree()
    const options = { allPairs: true, lexical: true }
    const parts = extractFeatureParts(b, 0, 1, tree, undefined, options)
    const flat = extractFeatures(b, 0, 1, tree, undefined, options)
    const weights: Record<string, number> = {}
    flat.forEach((f, i) => {
      weights[f] = (i % 7) - 3
    })
    const model = new LinearModel({ bias: 0.5, weights, features: options })
    expect(model.score(parts)).toBeCloseTo(model.score(flat), 9)
    expect(weights[pairKey(parts.first[0]!, parts.first[1]!)]).toBeDefined()
  })

  it('ignores pairs when the model was not trained with them', async () => {
    const b = await bunsetsuOf('太郎は本を読んだ。')
    const parts = extractFeatureParts(b, 0, 1, new PartialTree())
    const model = new LinearModel({
      bias: 0,
      weights: { [parts.first[0]!]: 2, [pairKey(parts.first[0]!, parts.first[1]!)]: 100 },
    })
    expect(model.score(parts)).toBe(2)
  })
})

describe('HashedModel', () => {
  it('adds up exactly the table entries hashFeatureParts names, times the scale, plus the bias', async () => {
    const b = await bunsetsuOf('太郎は花子が読んだ本を次郎に渡した。')
    for (const allPairs of [false, true]) {
      const data: HashedModelData = {
        bias: -0.25,
        bits: 10,
        scale: 0.5,
        table: randomTable(10, 3),
        features: { allPairs, nextCandidate: true },
      }
      const model = new HashedModel(data)
      const parts = extractFeatureParts(b, 0, 2, new PartialTree(), undefined, data.features)
      const ids = hashFeatureParts(parts, allPairs, 2 ** 10 - 1)
      const n = parts.first.length
      expect(ids.length).toBe(n + parts.conj.length + (allPairs ? (n * (n - 1)) / 2 : 0))
      const expected = -0.25 + 0.5 * ids.reduce((sum, id) => sum + data.table[id]!, 0)
      expect(model.score(parts)).toBeCloseTo(expected, 9)
    }
  })

  it('rejects a table whose length is not 2^bits', () => {
    expect(() => new HashedModel({ bias: 0, bits: 4, scale: 1, table: new Int8Array(15) })).toThrow()
  })

  it('survives the binary form and the JSON form unchanged', () => {
    const data: HashedModelData = {
      bias: 1.5,
      bits: 8,
      scale: 0.125,
      table: randomTable(8, 11),
      calibration: { a: -1, b: 0.5 },
      features: { allPairs: true },
      decoder: 'shift-reduce',
    }
    const fromBinary = decodeHashedModel(encodeHashedModel(data))
    expect(fromBinary).toEqual(data)
    const viaJSON = createModel(JSON.parse(JSON.stringify(hashedModelToJSON(data))))
    expect(viaJSON).toBeInstanceOf(HashedModel)
    expect((viaJSON as HashedModel).data).toEqual(data)
    expect(createModel(encodeHashedModel(data))).toBeInstanceOf(HashedModel)
  })

  it('loads through loadParser({ model }) in binary and in JSON form', async () => {
    const data: HashedModelData = { bias: 1, bits: 8, scale: 1, table: new Int8Array(256) }
    for (const model of [encodeHashedModel(data), hashedModelToJSON(data), data]) {
      const parser = await loadParser({ model })
      const result = await parser.parse('猫が寝る。', true)
      expect(result[0]!.head).toBe(1)
      expect((result[0] as { confidence?: Confidence }).confidence!.score).toBe(1)
    }
  })
})

describe('a model trained for the ranking decoder', () => {
  it('is decoded by candidate ranking, with a confidence for every non-root bunsetsu', async () => {
    const b = await bunsetsuOf('太郎は花子が読んだ本を次郎に渡した。')
    const last = b.length - 1
    // one weight: prefer the sentence-final candidate
    const model = new LinearModel({
      bias: 0,
      weights: { 'head_is_final=true': 2 },
      decoder: 'ranking',
      calibration: { a: -1, b: 0 },
    })
    expect(decodeHeads(b, model)).toEqual([...b.slice(0, last).map(() => last), null])

    const parsed = parseWithModel(b, model, true) as Array<Bunsetsu & { confidence: Confidence | null }>
    expect(validateParse(parsed)).toBe(true)
    expect(parsed[last]!.confidence).toBeNull()
    for (const p of parsed.slice(0, last)) {
      expect(p.confidence).not.toBeNull()
      expect(Number.isFinite(p.confidence!.score)).toBe(true)
      expect(Number.isFinite(p.confidence!.probability)).toBe(true)
    }
    // the second-to-last bunsetsu has one candidate: no decision was made
    expect(parsed[last - 1]!.confidence!.forced).toBe(true)
    // the others chose between candidates: the score is the margin to the runner-up
    expect(parsed[0]!.confidence).toMatchObject({ forced: false, score: 2 })
  })
})
