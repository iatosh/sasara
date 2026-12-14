import { tokenize } from 'kuromojin'
import { describe, expect, it } from 'vitest'
import { chunk } from '../src/chunker.js'
import { extractFeatureParts, extractSideValues, PartialTree } from '../src/features.js'
import {
  type LowRankForm,
  lowRankDegree,
  lowRankScore,
  lowRankTerm,
  rareValue,
  type SideRows,
  sideRows,
  valueRow,
} from '../src/lowrank.js'
import {
  createModel,
  decodeHashedModel,
  encodeHashedModel,
  fnv1a,
  HashedModel,
  type HashedModelData,
  hashedModelToJSON,
} from '../src/model.js'
import type { Bunsetsu } from '../src/types.js'
import {
  lossGradient,
  lossValue,
  lowRankGradient,
  parseLowRankConfig,
  quantizeVectors,
} from '../train/train-lowrank.js'
import { mulberry32 } from '../train/train.js'

const FORMS: LowRankForm[] = ['bilinear', 'trilinear', 'fm']
const FEATURES = { allPairs: true, nextCandidate: true }

async function bunsetsuOf(text: string): Promise<Bunsetsu[]> {
  return chunk([...(await tokenize(text))])
}

function randomTable(length: number, seed: number): Int8Array {
  const rng = mulberry32(seed)
  return Int8Array.from({ length }, () => Math.floor(rng() * 255) - 127)
}

function keysOf(values: readonly string[]): Int32Array {
  return Int32Array.from(new Set(values.map((v) => fnv1a(v) | 0))).sort()
}

async function fixture() {
  const b = await bunsetsuOf('太郎は図書館で本を読んだ。')
  const tree = new PartialTree()
  tree.record(b, 2, 3)
  const sides = extractSideValues(b, 0, 3, tree)
  const keys = keysOf([...sides.dep, ...sides.head, ...sides.context])
  return { b, tree, sides, keys }
}

describe('extractSideValues', () => {
  it('splits the values of a decision into dependent, head, and context', async () => {
    const { sides } = await fixture()
    expect(sides.dep).toContain('d_surface=太郎')
    expect(sides.dep).toContain('d_particle=は')
    expect(sides.head).toContain('h_base=読む')
    expect(sides.head).toContain('h_has=を')
    expect(sides.head).not.toContain('h_has=が')
    expect(sides.context).toEqual(['c_distance=3-5', 'c_comma=false'])
  })

  it('is attached to the feature parts only when asked for, and leaves the features alone', async () => {
    const { b, tree, sides } = await fixture()
    const plain = extractFeatureParts(b, 0, 3, tree, undefined, FEATURES)
    const withSides = extractFeatureParts(b, 0, 3, tree, undefined, { ...FEATURES, sideValues: true })
    expect(Object.keys(plain)).toEqual(['first', 'conj'])
    expect(withSides).toEqual({ ...plain, sides })
  })
})

describe('valueRow', () => {
  it('sends a value that is not in the table to the <RARE> row of its kind', () => {
    const keys = keysOf(['d_surface=本', 'd_surface=<RARE>', 'h_pos=名詞'])
    expect(rareValue('d_surface=太郎')).toBe('d_surface=<RARE>')
    expect(valueRow(keys, 'd_surface=太郎')).toBe(valueRow(keys, 'd_surface=<RARE>'))
    expect(valueRow(keys, 'd_surface=本')).not.toBe(valueRow(keys, 'd_surface=<RARE>'))
    expect(valueRow(keys, 'h_surface=太郎')).toBe(-1)
  })
})

describe('HashedModel with a low-rank term', () => {
  it('scores exactly like the linear model when every vector is zero', async () => {
    const { b, tree, keys } = await fixture()
    const base: HashedModelData = { bias: 0.25, bits: 10, scale: 0.01, table: randomTable(1024, 7), features: FEATURES }
    const linear = new HashedModel(base)
    for (const form of FORMS) {
      const model = new HashedModel({
        ...base,
        lowRank: { rank: 8, scale: 0.5, form, keys, vectors: new Int8Array(keys.length * 8) },
      })
      expect(model.features.sideValues).toBe(true)
      for (const [dep, head] of [[0, 1], [0, 3], [1, 3]] as const) {
        const got = model.score(extractFeatureParts(b, dep, head, tree, undefined, model.features))
        const want = linear.score(extractFeatureParts(b, dep, head, tree, undefined, linear.features))
        expect(got).toBe(want)
      }
    }
  })

  it('adds the term of the vectors to the linear score', async () => {
    const { b, tree, sides, keys } = await fixture()
    const base: HashedModelData = { bias: 0.25, bits: 10, scale: 0.01, table: randomTable(1024, 7), features: FEATURES }
    for (const form of FORMS) {
      const lowRank = { rank: 4, scale: 0.03, form, keys, vectors: randomTable(keys.length * 4, 11) }
      const model = new HashedModel({ ...base, lowRank })
      const parts = extractFeatureParts(b, 0, 3, tree, undefined, model.features)
      const linear = new HashedModel(base).score(parts)
      const term = lowRankScore(lowRank, sides)
      expect(term).not.toBe(0)
      expect(model.score(parts)).toBe(linear + term)
    }
  })

  it('keeps a model without the term as it was', () => {
    const data: HashedModelData = { bias: 1, bits: 6, scale: 0.5, table: randomTable(64, 3), features: FEATURES }
    const model = createModel(encodeHashedModel(data)) as HashedModel
    expect(model.features).toEqual(FEATURES)
    expect(decodeHashedModel(encodeHashedModel(data))).toEqual(data)
    expect('lowRank' in hashedModelToJSON(data)).toBe(false)
  })

  it('rejects a table whose size does not match its keys and rank', () => {
    const data: HashedModelData = {
      bias: 0,
      bits: 4,
      scale: 1,
      table: new Int8Array(16),
      lowRank: { rank: 4, scale: 1, keys: new Int32Array(3), vectors: new Int8Array(8) },
    }
    expect(() => new HashedModel(data)).toThrow()
  })
})

describe('low-rank table round trip', () => {
  it('survives the binary and the JSON form of the model, and both score the same', async () => {
    const { b, tree, keys } = await fixture()
    for (const form of FORMS) {
      const data: HashedModelData = {
        bias: -0.5,
        bits: 8,
        scale: 0.02,
        table: randomTable(256, 5),
        features: FEATURES,
        lowRank: { rank: 6, scale: 0.0123, form, keys, vectors: randomTable(keys.length * 6, 9) },
      }
      const fromBinary = decodeHashedModel(encodeHashedModel(data))
      expect(fromBinary.lowRank).toEqual(data.lowRank)
      expect(fromBinary.table).toEqual(data.table)

      const json = JSON.parse(JSON.stringify(hashedModelToJSON(data)))
      const viaJSON = createModel(json)
      const viaBinary = createModel(encodeHashedModel(data))
      const direct = new HashedModel(data)
      expect((viaJSON as HashedModel).data.lowRank).toEqual(data.lowRank)
      const parts = extractFeatureParts(b, 0, 3, tree, undefined, direct.features)
      expect(viaJSON.score(parts)).toBe(direct.score(parts))
      expect(viaBinary.score(parts)).toBe(direct.score(parts))
    }
  })

  it('quantizes float vectors to Int8 within half a step, and the term stays close', async () => {
    const { sides, keys } = await fixture()
    const rank = 5
    const rng = mulberry32(4)
    const vectors = Float64Array.from({ length: keys.length * rank }, () => (rng() - 0.5) * 0.4)
    const rows = sideRows(keys, sides)
    for (const form of FORMS) {
      const data = quantizeVectors(vectors, rank, keys, form)
      expect(data.vectors).toBeInstanceOf(Int8Array)
      for (let i = 0; i < vectors.length; i++) {
        expect(Math.abs(data.vectors[i]! * data.scale - vectors[i]!)).toBeLessThanOrEqual(data.scale / 2 + 1e-12)
      }
      const exact = lowRankTerm(vectors, rank, rows, form)
      expect(Math.abs(lowRankScore(data, sides) - exact)).toBeLessThan(0.05)
      expect(lowRankDegree(data.form)).toBe(form === 'trilinear' ? 3 : 2)
    }
  })
})

describe('closed-form gradients', () => {
  const dep = [0, 2, 5]
  const head = [1, 3, 4, 7]
  const context = [6, 8]
  const rows: SideRows = { dep, head, context }
  const rank = 3

  function randomVectors(seed: number): Float64Array {
    const rng = mulberry32(seed)
    return Float64Array.from({ length: 9 * rank }, () => (rng() - 0.5) * 0.8)
  }

  it('match finite differences of the loss for every vector component', () => {
    const order = [...dep, ...head, ...context]
    for (const form of FORMS) {
      for (const y of [1, -1]) {
        const v = randomVectors(form.length + y)
        const linear = 0.3
        const loss = (): number => lossValue('logistic', y, linear + lowRankTerm(v, rank, rows, form))
        const g = lossGradient('logistic', y, linear + lowRankTerm(v, rank, rows, form))
        const out = new Float64Array(order.length * rank)
        lowRankGradient(v, rank, rows, form, out)
        order.forEach((row, i) => {
          for (let d = 0; d < rank; d++) {
            const at = row * rank + d
            const kept = v[at]!
            const h = 1e-6
            v[at] = kept + h
            const up = loss()
            v[at] = kept - h
            const down = loss()
            v[at] = kept
            expect(g * out[i * rank + d]!).toBeCloseTo((up - down) / (2 * h), 7)
          }
        })
      }
    }
  })

  it('match finite differences of the loss for the score, which is the gradient of a linear weight', () => {
    for (const y of [1, -1]) {
      for (const s of [-2, -0.1, 0.4, 3]) {
        const h = 1e-6
        const numeric = (lossValue('logistic', y, s + h) - lossValue('logistic', y, s - h)) / (2 * h)
        expect(lossGradient('logistic', y, s)).toBeCloseTo(numeric, 7)
        expect(lossGradient('logistic', y, s)).toBeCloseTo(-y / (1 + Math.exp(y * s)), 12)
      }
    }
    expect(lossGradient('hinge', 1, 0.5)).toBe(-1)
    expect(lossGradient('hinge', 1, 1.5)).toBe(0)
    expect(lossGradient('hinge', -1, 0.5)).toBe(1)
  })
})

describe('parseLowRankConfig', () => {
  it('reads the linear model, the rank, and the options', () => {
    const config = parseLowRankConfig('pairs+next+hash18+r16+frozen+fm+lr=0.1+min=2')
    expect(config.baseName).toBe('pairs+next+hash18')
    expect(config.features).toEqual({ allPairs: true, nextCandidate: true })
    expect(config.hashBits).toBe(18)
    expect(config.minCount).toBe(2)
    expect(config.lowRank).toMatchObject({ rank: 16, linear: 'frozen', form: 'fm', rate: 0.1 })
  })

  it('is the perceptron model itself without r<rank>', () => {
    expect(parseLowRankConfig('next+hash18').lowRank).toBeUndefined()
    expect(() => parseLowRankConfig('pairs+r8')).toThrow()
  })
})
