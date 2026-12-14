import { describe, expect, it } from 'vitest'
import { extractFeatureParts, type FeatureParts, PartialTree } from '../src/features.js'
import { decodeHeads } from '../src/inference.js'
import { createModel, type ScoringModel } from '../src/model.js'
import type { Bunsetsu, KuromojiToken } from '../src/types.js'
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

function fitModel(hashBits?: number) {
  const fit = fitPrepared(prepareTraining(TRAIN, { epochs: 3, hashBits }), DEV, 1)
  const bytes = serializeFit(fit)
  const model = createModel(
    fit.hashed ? bytes : (JSON.parse(new TextDecoder().decode(bytes)) as never),
  )
  return { fit, model }
}

const DEV: DevSet = {
  bunsetsu: [WITH_RARE, COMMON, sentence(['未知', '猫', '魚'], [2, 2, null])],
  goldHeads: [
    [2, 2, null],
    [1, 2, null],
    [2, 2, null],
  ],
}

describe('a rare surface form in training and in parse()', () => {
  it('gets the same features from the trainer as the decoder behind parse() scores', () => {
    const { model } = fitModel()
    const scored: FeatureParts[] = []
    const spy: ScoringModel = {
      features: model.features,
      chunker: undefined,
      score: (parts) => {
        scored.push(parts)
        return model.score(parts)
      },
      probability: (score) => model.probability(score),
    }
    decodeHeads(WITH_RARE, spy)

    const seen = scored.flatMap((parts) => [...parts.first, ...parts.conj])
    const trained = extractFeatureParts(WITH_RARE, 0, 1, new PartialTree(), undefined, model.features)
    expect(trained.first).toContain('head_surface=珍獣')
    expect(scored).toContainEqual(trained)
    expect(seen.filter((f) => f.includes('<RARE>'))).toEqual([])
  })

  it('gives the rare form a weight of its own when training', () => {
    const rareFirst = sentence(['珍獣', '猫', '魚'], [2, 2, null])
    const dev: DevSet = {
      bunsetsu: [rareFirst, COMMON],
      goldHeads: [
        [2, 2, null],
        [1, 2, null],
      ],
    }
    const fit = fitPrepared(prepareTraining([rareFirst, COMMON], { epochs: 40 }), dev, 1)
    const keys = Object.keys(fit.linear?.weights ?? {})
    expect(keys).toContain('dep_surface=珍獣')
    expect(keys.filter((k) => k.includes('<RARE>'))).toEqual([])
  })
})

describe('dev UAS reported by training', () => {
  for (const hashBits of [undefined, 12]) {
    it(`equals the UAS of the written model decoded as parse() does (hashBits=${hashBits})`, () => {
      const { fit, model } = fitModel(hashBits)
      const uas = computeUAS(
        DEV.bunsetsu.map((b) => decodeHeads(b, model)),
        DEV.goldHeads,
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
