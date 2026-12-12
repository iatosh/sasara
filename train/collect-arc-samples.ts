import { parseWithModel, type Confidence } from '../src/inference.js'
import type { ScoringModel } from '../src/model.js'
import type { Bunsetsu } from '../src/types.js'
import { alignedToBunsetsu } from './align.js'
import { loadGoldCorpus } from './corpus.js'

export interface ArcSample {
  absScore: number
  correct: boolean
  forced: boolean
}

export async function collectArcSamples(conlluPath: string, model: ScoringModel): Promise<ArcSample[]> {
  const { sentences: aligned } = await loadGoldCorpus(conlluPath)

  const samples: ArcSample[] = []
  for (const sentence of aligned) {
    const goldBunsetsu = alignedToBunsetsu(sentence, 'gold')
    const goldHeads = goldBunsetsu.map((b) => b.head)
    const blank: Bunsetsu[] = alignedToBunsetsu(sentence, 'none')
    const predicted = parseWithModel(blank, model, true) as Array<
      Bunsetsu & { confidence: Confidence | null }
    >
    predicted.forEach((b, i) => {
      if (b.confidence === null) return
      samples.push({
        absScore: Math.abs(b.confidence.score),
        correct: b.head === goldHeads[i],
        forced: b.confidence.forced,
      })
    })
  }
  return samples
}
