import { readFile } from 'node:fs/promises'
import { parseWithModel, type Confidence } from '../src/inference.js'
import type { ScoringModel } from '../src/model.js'
import type { Bunsetsu } from '../src/types.js'
import { alignAll } from './align.js'
import { parseConlluGold } from './gold.js'
import { alignedToBunsetsu } from './train.js'

export interface ArcSample {
  absScore: number
  correct: boolean
  forced: boolean
}

/**
 * Runs the model over every sentence in conlluPath and collects one sample per
 * non-root attach decision (forced end-of-sentence merges included - see T3/T7
 * notes on why: forced vs non-forced error rates were empirically indistinguishable).
 * Used both to report calibration quality and, in the production retrain, to fit the
 * shipped model's Platt coefficients.
 */
export async function collectArcSamples(conlluPath: string, model: ScoringModel): Promise<ArcSample[]> {
  const source = await readFile(conlluPath, 'utf-8')
  const golds = parseConlluGold(source)
  const { sentences: aligned } = await alignAll(golds)

  const samples: ArcSample[] = []
  for (const sentence of aligned) {
    const goldBunsetsu = alignedToBunsetsu(sentence, 'gold')
    const goldHeads = goldBunsetsu.map((b) => b.head)
    const blank: Bunsetsu[] = alignedToBunsetsu(sentence, 'none')
    const predicted = parseWithModel(blank, model, true) as Array<
      Bunsetsu & { confidence: Confidence | null }
    >
    predicted.forEach((b, i) => {
      if (b.confidence === null) return // root: never attaches, no confidence
      samples.push({
        absScore: Math.abs(b.confidence.score),
        correct: b.head === goldHeads[i],
        forced: b.confidence.forced,
      })
    })
  }
  return samples
}
