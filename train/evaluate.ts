import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chunk } from '../src/chunker.js'
import { LinearModel } from '../src/model.js'
import { parseRuleBased } from '../src/parser.js'
import type { Bunsetsu } from '../src/types.js'
import { alignAll } from './align.js'
import { parseConlluGold } from './gold.js'
import { alignedToBunsetsu, computeUAS, decodeShiftReduce } from './train.js'

interface BoundaryCounts {
  tp: number
  fp: number
  fn: number
}

function internalBoundaries(groupSizes: readonly number[]): Set<number> {
  const boundaries = new Set<number>()
  let acc = 0
  for (let i = 0; i < groupSizes.length - 1; i++) {
    acc += groupSizes[i]!
    boundaries.add(acc)
  }
  return boundaries
}

function accumulateBoundaryCounts(
  counts: BoundaryCounts,
  predictedSizes: readonly number[],
  goldSizes: readonly number[],
): void {
  const predicted = internalBoundaries(predictedSizes)
  const gold = internalBoundaries(goldSizes)
  for (const b of predicted) {
    if (gold.has(b)) counts.tp++
    else counts.fp++
  }
  for (const b of gold) {
    if (!predicted.has(b)) counts.fn++
  }
}

function f1FromCounts(counts: BoundaryCounts): { precision: number; recall: number; f1: number } {
  const precision = counts.tp === 0 ? 0 : counts.tp / (counts.tp + counts.fp)
  const recall = counts.tp === 0 ? 0 : counts.tp / (counts.tp + counts.fn)
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall)
  return { precision, recall, f1 }
}

export interface EvaluateReport {
  sentences: number
  modelUAS: number
  baselineUAS: number
  boundaryF1: number
  boundaryPrecision: number
  boundaryRecall: number
}

export async function evaluate(conlluPath: string, modelPath: string): Promise<EvaluateReport> {
  const model = await LinearModel.load(modelPath)
  const source = await readFile(conlluPath, 'utf-8')
  const golds = parseConlluGold(source)
  const { sentences: aligned } = await alignAll(golds)

  const goldBunsetsuList: Bunsetsu[][] = []
  const modelPredicted: Array<Array<number | null>> = []
  const baselinePredicted: Array<Array<number | null>> = []
  const boundaryCounts: BoundaryCounts = { tp: 0, fp: 0, fn: 0 }

  for (const sentence of aligned) {
    const goldBunsetsu = alignedToBunsetsu(sentence, 'gold')
    goldBunsetsuList.push(goldBunsetsu)

    const blank = alignedToBunsetsu(sentence, 'none')
    modelPredicted.push(decodeShiftReduce(blank, model))
    baselinePredicted.push(parseRuleBased(blank).map((b) => b.head))

    const predictedChunks = chunk(sentence.tokens)
    accumulateBoundaryCounts(
      boundaryCounts,
      predictedChunks.map((b) => b.tokens.length),
      sentence.bunsetsu.map((b) => b.tokens.length),
    )
  }

  const goldHeads = goldBunsetsuList.map((s) => s.map((b) => b.head))
  const modelUAS = computeUAS(modelPredicted, goldHeads)
  const baselineUAS = computeUAS(baselinePredicted, goldHeads)
  const { precision, recall, f1 } = f1FromCounts(boundaryCounts)

  return {
    sentences: aligned.length,
    modelUAS,
    baselineUAS,
    boundaryF1: f1,
    boundaryPrecision: precision,
    boundaryRecall: recall,
  }
}

async function main(): Promise<void> {
  const root = path.dirname(fileURLToPath(import.meta.url))
  const conlluPath = process.argv[2] ?? path.join(root, 'data', 'ja_gsd-ud-test.conllu')
  const modelPath = process.argv[3] ?? path.join(path.dirname(root), 'model', 'model.json')

  const report = await evaluate(conlluPath, modelPath)

  console.log(`sentences: ${report.sentences}`)
  console.log(`model UAS:    ${(report.modelUAS * 100).toFixed(2)}%`)
  console.log(`baseline UAS: ${(report.baselineUAS * 100).toFixed(2)}%`)
  console.log(`delta:        ${((report.modelUAS - report.baselineUAS) * 100).toFixed(2)}pt`)
  console.log(
    `bunsetsu boundary F1: ${(report.boundaryF1 * 100).toFixed(2)}% ` +
      `(P=${(report.boundaryPrecision * 100).toFixed(2)}% R=${(report.boundaryRecall * 100).toFixed(2)}%)`,
  )
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
}
