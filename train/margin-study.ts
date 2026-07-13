import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LinearModel } from '../src/model.js'
import { extractFeatures, PartialTree } from '../src/features.js'
import { runShiftReduce } from '../src/parser.js'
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

/**
 * Standalone re-run of shift-reduce with margin (score vs next-candidate score)
 * tracked. margin was rejected from the public Confidence API after this study
 * found its AUROC (~0.59-0.60) barely above chance vs |score|'s ~0.81-0.82 - this
 * function exists only to keep that measurement reproducible, decoupled from
 * inference.ts's decodeWithConfidence (which no longer computes margin at all).
 */
function decodeWithMargin(
  bunsetsu: readonly Bunsetsu[],
  model: LinearModel,
): Array<{ dep: number; head: number; margin: number; score: number; forced: boolean }> {
  const partialTree = new PartialTree()
  const records: Array<{ dep: number; head: number; margin: number; score: number; forced: boolean }> =
    []
  const recorded = new Set<number>()

  const scoreAt = (dep: number, head: number) =>
    model.score(extractFeatures(bunsetsu, dep, head, partialTree))

  runShiftReduce(
    bunsetsu.length,
    (dep, head) => {
      const s = scoreAt(dep, head)
      const nextHead = head + 1 < bunsetsu.length ? head + 1 : null
      const nextS = nextHead !== null ? scoreAt(dep, nextHead) : 0
      const attach = s > 0
      if (attach) {
        records.push({ dep, head, margin: s - nextS, score: s, forced: false })
        recorded.add(dep)
      }
      return attach
    },
    (dep, head) => {
      if (!recorded.has(dep)) {
        const s = scoreAt(dep, head)
        records.push({ dep, head, margin: s, score: s, forced: true })
        recorded.add(dep)
      }
      partialTree.record(bunsetsu, dep, head)
    },
  )

  return records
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
    const blank: Bunsetsu[] = alignedToBunsetsu(sentence, 'none')
    for (const r of decodeWithMargin(blank, model)) {
      samples.push({
        margin: r.margin,
        score: r.score,
        forced: r.forced,
        correct: r.head === goldHeads[r.dep],
      })
    }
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
