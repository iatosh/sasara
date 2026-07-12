import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LinearModel } from '../src/model.js'
import { parseWithModel, type Confidence } from '../src/inference.js'
import type { Bunsetsu } from '../src/types.js'
import { alignAll } from './align.js'
import { parseConlluGold } from './gold.js'
import { alignedToBunsetsu } from './train.js'
import { auroc } from './metrics.js'

interface Sample {
  margin: number
  score: number
  forced: boolean
  correct: boolean
}

export async function collectSamples(conlluPath: string, modelPath: string): Promise<Sample[]> {
  const model = await LinearModel.load(modelPath)
  const source = await readFile(conlluPath, 'utf-8')
  const golds = parseConlluGold(source)
  const { sentences: aligned } = await alignAll(golds)

  const samples: Sample[] = []
  for (const sentence of aligned) {
    const goldBunsetsu = alignedToBunsetsu(sentence, 'gold')
    const goldHeads = goldBunsetsu.map((b) => b.head)
    const blank = alignedToBunsetsu(sentence, 'none')
    const predicted = parseWithModel(blank, model, true) as Array<
      Bunsetsu & { confidence: Confidence | null }
    >
    predicted.forEach((b, i) => {
      if (b.confidence === null) return // root: never attaches, no confidence
      samples.push({
        margin: b.confidence.margin,
        score: b.confidence.score,
        forced: b.confidence.forced,
        correct: b.head === goldHeads[i],
      })
    })
  }
  return samples
}

/** Error rate within fixed-width margin buckets, for a human-readable calibration curve. */
function bucketize(samples: readonly Sample[], width: number): void {
  const buckets = new Map<number, { total: number; correct: number }>()
  for (const s of samples) {
    const key = Math.floor(s.margin / width) * width
    const b = buckets.get(key) ?? { total: 0, correct: 0 }
    b.total++
    if (s.correct) b.correct++
    buckets.set(key, b)
  }
  const keys = [...buckets.keys()].sort((a, b) => a - b)
  for (const k of keys) {
    const b = buckets.get(k)!
    const errRate = 1 - b.correct / b.total
    console.log(
      `  margin [${k.toFixed(1)}, ${(k + width).toFixed(1)}): n=${b.total}, error=${(errRate * 100).toFixed(1)}%`,
    )
  }
}

async function main(): Promise<void> {
  const root = path.dirname(fileURLToPath(import.meta.url))
  const conlluPath = process.argv[2] ?? path.join(root, 'data', 'ja_gsd-ud-dev.conllu')
  const modelPath = process.argv[3] ?? path.join(path.dirname(root), 'model', 'model.json')

  const samples = await collectSamples(conlluPath, modelPath)
  const nonForced = samples.filter((s) => !s.forced)
  const forced = samples.filter((s) => s.forced)

  console.log(`total attach decisions: ${samples.length}`)
  console.log(
    `forced end-of-sentence merges: ${forced.length} (${((forced.length / samples.length) * 100).toFixed(1)}%)`,
  )
  console.log(`overall error rate: ${((1 - samples.filter((s) => s.correct).length / samples.length) * 100).toFixed(2)}%`)
  console.log(
    `non-forced error rate: ${((1 - nonForced.filter((s) => s.correct).length / nonForced.length) * 100).toFixed(2)}%`,
  )
  if (forced.length > 0) {
    console.log(
      `forced error rate: ${((1 - forced.filter((s) => s.correct).length / forced.length) * 100).toFixed(2)}%`,
    )
  }

  const aucMargin = auroc(nonForced.map((s) => ({ score: s.margin, positive: s.correct })))
  const aucAbsScore = auroc(nonForced.map((s) => ({ score: Math.abs(s.score), positive: s.correct })))
  console.log(`\nAUROC (margin predicts correctness, non-forced only): ${aucMargin.toFixed(4)}`)
  console.log(`AUROC (|score| predicts correctness, non-forced only): ${aucAbsScore.toFixed(4)}`)

  console.log('\nnon-forced margin buckets:')
  bucketize(nonForced, 5)
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
