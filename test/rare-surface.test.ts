import { describe, expect, it } from 'vitest'
import {
  extractFeatureParts,
  type FeatureOptions,
  type FeatureParts,
  PartialTree,
} from '../src/features.js'
import { type Confidence, decodeHeads, loadParser, parseWithModel } from '../src/inference.js'
import { createModel, type ScoringModel } from '../src/model.js'
import { encodeSurfaceTable, RARE_SURFACE, surfaceFilterOf } from '../src/surface.js'
import type { Bunsetsu, KuromojiToken } from '../src/types.js'
import { buildSurfaceTable } from '../train/surface-filter.js'
import { computeUAS, type DevSet, fitPrepared, prepareTraining, serializeFit } from '../train/train.js'

function token(surface: string, pos = '名詞'): KuromojiToken {
  return {
    surface_form: surface,
    pos,
    pos_detail_1: '一般',
    pos_detail_2: '',
    pos_detail_3: '',
    conjugated_type: '',
    conjugated_form: '',
    basic_form: surface,
    reading: '',
    pronunciation: '',
  } as KuromojiToken
}

function sentence(words: readonly string[], heads: ReadonlyArray<number | null>): Bunsetsu[] {
  return words.map((w, index) => ({
    index,
    tokens: [token(w), token('を', '助詞')],
    surface: `${w}を`,
    head: heads[index] ?? null,
  }))
}

const COMMON = sentence(['猫', '魚', '猫'], [1, 2, null])
const WITH_RARE = sentence(['猫', '珍獣', '魚'], [2, 2, null])
const TRAIN = [COMMON, COMMON, WITH_RARE]

function surfaces(parts: FeatureParts): string[] {
  return [...parts.first, ...parts.conj].filter((f) => f.includes('surface='))
}

describe('surface table', () => {
  it('keeps the listed forms and maps every other form to the shared rare value', () => {
    const filter = surfaceFilterOf(encodeSurfaceTable(['猫', '魚'], 10))
    expect(filter('猫')).toBe('猫')
    expect(filter('魚')).toBe('魚')
    expect(filter('珍獣')).toBe(RARE_SURFACE)
    expect(filter('見たことのない語')).toBe(RARE_SURFACE)
  })

  it('is plain JSON, so it travels in the model header', () => {
    const table = encodeSurfaceTable(['猫'], 10)
    const copy = JSON.parse(JSON.stringify(table)) as typeof table
    expect(surfaceFilterOf(copy)('猫')).toBe('猫')
    expect(surfaceFilterOf(copy)('犬')).toBe(RARE_SURFACE)
  })

  it('keeps the forms seen at least k times in train', () => {
    const filter = surfaceFilterOf(buildSurfaceTable(TRAIN, 2, 10))
    expect(filter('猫')).toBe('猫')
    expect(filter('を')).toBe('を')
    expect(filter('珍獣')).toBe(RARE_SURFACE)
  })
})

describe('a rare surface form in training and in parse()', () => {
  const features: FeatureOptions = { rareSurface: buildSurfaceTable(TRAIN, 2, 10) }

  it('gets the same features from the extractor as the decoder behind parse() scores', () => {
    const seen: FeatureParts[] = []
    const spy: ScoringModel = {
      features,
      chunker: undefined,
      score(parts) {
        seen.push(parts)
        return -1
      },
      probability: () => Number.NaN,
    }
    const training = extractFeatureParts(WITH_RARE, 0, 1, new PartialTree(), undefined, features)
    expect(surfaces(training)).toContain(`head_surface=${RARE_SURFACE}`)
    expect(surfaces(training)).toContain('dep_surface=猫')

    for (const confidence of [false, true]) {
      seen.length = 0
      parseWithModel(WITH_RARE, spy, confidence)
      expect(seen[0]).toEqual(training)
    }
  })

  it('fires the rare weight through loadParser, and not for a model without the table', async () => {
    const weights = { [`dep_surface=${RARE_SURFACE}`]: 5 }
    const tokens = [token('珍獣'), token('を', '助詞'), token('食べる', '動詞')]
    const withTable = await loadParser({ model: { bias: 0, weights, features }, chunker: 'rules' })
    const without = await loadParser({ model: { bias: 0, weights }, chunker: 'rules' })
    const score = (parsed: Bunsetsu[]): number | undefined =>
      (parsed[0] as Bunsetsu & { confidence?: Confidence | null }).confidence?.score
    expect(score(withTable.parseSync(tokens, true))).toBe(5)
    expect(score(without.parseSync(tokens, true))).toBe(0)
  })
})

describe('dev UAS reported by training', () => {
  const dev: DevSet = {
    bunsetsu: [WITH_RARE, COMMON, sentence(['未知', '猫', '魚'], [2, 2, null])],
    goldHeads: [
      [2, 2, null],
      [1, 2, null],
      [2, 2, null],
    ],
  }

  for (const hashBits of [undefined, 12]) {
    it(`equals the UAS of the written model decoded as parse() does (hashBits=${hashBits})`, () => {
      const features: FeatureOptions = { rareSurface: buildSurfaceTable(TRAIN, 2, 10) }
      const fit = fitPrepared(prepareTraining(TRAIN, { epochs: 3, features, hashBits }), dev, 1)
      const bytes = serializeFit(fit)
      const model = createModel(
        fit.hashed ? bytes : (JSON.parse(new TextDecoder().decode(bytes)) as never),
      )
      expect(model.features.rareSurface).toEqual(features.rareSurface)
      const uas = computeUAS(
        dev.bunsetsu.map((b) => decodeHeads(b, model)),
        dev.goldHeads,
      )
      expect(fit.prunedDevUAS).toBe(uas)
    })
  }

  it('does not let a training-only filter change the reported UAS', () => {
    const swap = (raw: string): string => (raw === '魚' ? '珍獣' : raw === '珍獣' ? '魚' : raw)
    const twoSentences: DevSet = {
      bunsetsu: [COMMON, WITH_RARE],
      goldHeads: [
        [1, 2, null],
        [2, 2, null],
      ],
    }
    const fit = fitPrepared(
      prepareTraining([COMMON, WITH_RARE], { epochs: 40, surfaceFilter: swap, hashBits: 12 }),
      twoSentences,
      1,
    )
    const model = createModel(serializeFit(fit))
    const uas = computeUAS(
      twoSentences.bunsetsu.map((b) => decodeHeads(b, model)),
      twoSentences.goldHeads,
    )
    expect(uas).toBeLessThan(1)
    expect(fit.prunedDevUAS).toBe(uas)
  })
})
