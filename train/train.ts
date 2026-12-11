import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractFeatures, PartialTree, type SurfaceFilter } from '../src/features.js'
import { LinearModel, type LinearModelData } from '../src/model.js'
import { runShiftReduce, validateParse } from '../src/parser.js'
import type { Bunsetsu } from '../src/types.js'
import type { AlignedSentence } from './align.js'
import { alignAll } from './align.js'
import { parseConlluGold } from './gold.js'

export interface OracleExample {
  depIndex: number
  headIndex: number
  label: boolean
}

export interface OracleResult {
  examples: OracleExample[]
  consistent: boolean
}

export function deriveOracleExamples(gold: readonly Bunsetsu[]): OracleResult {
  const n = gold.length
  const examples: OracleExample[] = []

  const heads = runShiftReduce(n, (dep, head) => {
    const label = gold[dep]?.head === head
    examples.push({ depIndex: dep, headIndex: head, label })
    return label
  })

  const consistent = heads.every((h, i) => h === gold[i]?.head)
  return { examples, consistent }
}

export function decodeShiftReduce(
  bunsetsu: readonly Bunsetsu[],
  model: LinearModel,
  surfaceFilter?: SurfaceFilter,
): Array<number | null> {
  const partialTree = new PartialTree()
  return runShiftReduce(
    bunsetsu.length,
    (dep, head) =>
      model.score(extractFeatures(bunsetsu, dep, head, partialTree, surfaceFilter)) > 0,
    (dep, head) => partialTree.record(bunsetsu, dep, head),
  )
}

export function alignedToBunsetsu(
  aligned: AlignedSentence,
  headSource: 'gold' | 'none',
): Bunsetsu[] {
  return aligned.bunsetsu.map((b, index) => ({
    index,
    tokens: [...b.tokens],
    surface: b.tokens.map((t) => t.surface_form).join(''),
    head: headSource === 'gold' ? b.head : null,
  }))
}

export function computeUAS(
  predicted: ReadonlyArray<ReadonlyArray<number | null>>,
  gold: ReadonlyArray<ReadonlyArray<number | null>>,
): number {
  let correct = 0
  let total = 0
  for (let s = 0; s < gold.length; s++) {
    const gs = gold[s]!
    const ps = predicted[s]!
    for (let i = 0; i < gs.length; i++) {
      if (gs[i] === null) continue
      total++
      if (ps[i] === gs[i]) correct++
    }
  }
  return total === 0 ? 0 : correct / total
}

interface TrainingExample {
  features: string[]
  label: boolean
}

interface TrainingSentence {
  bunsetsu: Bunsetsu[]
  examples: TrainingExample[]
}

export interface OracleDiscardBreakdown {
  total: number
  nonProjective: number
  unexplained: number
}

function buildTrainingSentences(
  golds: readonly Bunsetsu[][],
  surfaceFilter?: SurfaceFilter,
): {
  sentences: TrainingSentence[]
  discardBreakdown: OracleDiscardBreakdown
} {
  const sentences: TrainingSentence[] = []
  const discardBreakdown: OracleDiscardBreakdown = { total: 0, nonProjective: 0, unexplained: 0 }

  for (const bunsetsu of golds) {
    const { examples, consistent } = deriveOracleExamples(bunsetsu)
    if (!consistent) {
      discardBreakdown.total++
      if (validateParse(bunsetsu)) discardBreakdown.unexplained++
      else discardBreakdown.nonProjective++
      continue
    }
    const partialTree = new PartialTree()
    const trainingExamples: TrainingExample[] = examples.map((ex) => {
      const features = extractFeatures(
        bunsetsu,
        ex.depIndex,
        ex.headIndex,
        partialTree,
        surfaceFilter,
      )
      if (ex.label) partialTree.record(bunsetsu, ex.depIndex, ex.headIndex)
      return { features, label: ex.label }
    })

    sentences.push({ bunsetsu, examples: trainingExamples })
  }

  return { sentences, discardBreakdown }
}

export function mulberry32(seed: number): () => number {
  let state = seed | 0
  return () => {
    state = (state + 0x6d2b79f5) | 0
    let t = Math.imul(state ^ (state >>> 15), 1 | state)
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296
  }
}

export function shuffle<T>(items: T[], rng: () => number = Math.random): void {
  for (let i = items.length - 1; i > 0; i--) {
    const j = Math.floor(rng() * (i + 1))
    const tmp = items[i]!
    items[i] = items[j]!
    items[j] = tmp
  }
}

class AveragedPerceptronTrainer {
  private readonly weights: Record<string, number> = Object.create(null)
  private readonly totals: Record<string, number> = Object.create(null)
  private readonly lastUpdate: Record<string, number> = Object.create(null)
  private bias = 0
  private totalBias = 0
  private lastBiasUpdate = 0
  private step = 0

  observe(features: readonly string[], label: boolean): void {
    this.step++
    const y = label ? 1 : -1

    let score = this.bias
    for (const f of features) score += this.weights[f] ?? 0
    const predicted = score > 0 ? 1 : -1

    if (predicted !== y) {
      this.touchBias()
      this.bias += y
      for (const f of features) this.touch(f)
      for (const f of features) this.weights[f] = (this.weights[f] ?? 0) + y
    }
  }

  private touch(f: string): void {
    const w = this.weights[f] ?? 0
    const last = this.lastUpdate[f] ?? 0
    this.totals[f] = (this.totals[f] ?? 0) + w * (this.step - last)
    this.lastUpdate[f] = this.step
  }

  private touchBias(): void {
    this.totalBias += this.bias * (this.step - this.lastBiasUpdate)
    this.lastBiasUpdate = this.step
  }

  snapshot(): LinearModelData {
    if (this.step === 0) return { bias: 0, weights: {} }
    const weights: Record<string, number> = {}
    for (const f of Object.keys(this.weights)) {
      const w = this.weights[f] ?? 0
      const last = this.lastUpdate[f] ?? 0
      const total = (this.totals[f] ?? 0) + w * (this.step - last)
      weights[f] = total / this.step
    }
    const totalBiasNow = this.totalBias + this.bias * (this.step - this.lastBiasUpdate)
    return { bias: totalBiasNow / this.step, weights }
  }
}

function pruneLowWeights(data: LinearModelData, threshold: number): LinearModelData {
  const weights: Record<string, number> = {}
  for (const [f, w] of Object.entries(data.weights)) {
    if (Math.abs(w) >= threshold) weights[f] = w
  }
  return { bias: data.bias, weights }
}

function roundWeights(data: LinearModelData, decimals: number): LinearModelData {
  const factor = 10 ** decimals
  const weights: Record<string, number> = {}
  for (const [f, w] of Object.entries(data.weights)) {
    const rounded = Math.round(w * factor) / factor
    if (rounded !== 0) weights[f] = rounded
  }
  return { bias: Math.round(data.bias * factor) / factor, weights }
}

const PRUNE_THRESHOLD_CANDIDATES = [0, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 3, 5, 8, 12, 20]
const PRUNE_UAS_TOLERANCE = 0.002

function selectPruneThreshold(
  snapshot: LinearModelData,
  devBunsetsu: readonly Bunsetsu[][],
  devGoldHeads: ReadonlyArray<ReadonlyArray<number | null>>,
  unprunedUAS: number,
  surfaceFilter?: SurfaceFilter,
): { threshold: number; uas: number } {
  let best = { threshold: 0, uas: unprunedUAS }
  for (const threshold of PRUNE_THRESHOLD_CANDIDATES) {
    const pruned = pruneLowWeights(snapshot, threshold)
    const model = new LinearModel(pruned)
    const predicted = devBunsetsu.map((b) => decodeShiftReduce(b, model, surfaceFilter))
    const uas = computeUAS(predicted, devGoldHeads)
    if (unprunedUAS - uas <= PRUNE_UAS_TOLERANCE) best = { threshold, uas }
  }
  return best
}

export interface TrainOptions {
  epochs: number
  surfaceFilter?: SurfaceFilter
  seed?: number
  trainGoldOverride?: Bunsetsu[][]
}

export interface TrainReport {
  trainSentences: number
  trainOracleDiscard: OracleDiscardBreakdown
  devSentences: number
  devOracleDiscard: OracleDiscardBreakdown
  bestEpoch: number
  bestDevUAS: number
  pruneThreshold: number
  prunedDevUAS: number
  modelBytes: number
}

export async function loadAlignedGold(conlluPath: string): Promise<Bunsetsu[][]> {
  const source = await readFile(conlluPath, 'utf-8')
  const golds = parseConlluGold(source)
  const { sentences } = await alignAll(golds)
  return sentences.map((s) => alignedToBunsetsu(s, 'gold'))
}

export async function train(
  dataDir: string,
  modelOutPath: string,
  options: TrainOptions = { epochs: 20 },
): Promise<TrainReport> {
  const trainGold =
    options.trainGoldOverride ??
    (await loadAlignedGold(path.join(dataDir, 'ja_gsd-ud-train.conllu')))

  const devSource = await readFile(path.join(dataDir, 'ja_gsd-ud-dev.conllu'), 'utf-8')
  const devGolds = parseConlluGold(devSource)
  const { sentences: devAligned } = await alignAll(devGolds)

  const { sentences: trainSentences, discardBreakdown: trainOracleDiscard } = buildTrainingSentences(
    trainGold,
    options.surfaceFilter,
  )
  const devGoldForTrain = await loadAlignedGold(path.join(dataDir, 'ja_gsd-ud-dev.conllu'))
  const { discardBreakdown: devOracleDiscard } = buildTrainingSentences(devGoldForTrain)
  const devAllBunsetsu = devAligned.map((s) => alignedToBunsetsu(s, 'gold'))
  const devAllGoldHeads = devAllBunsetsu.map((s) => s.map((b) => b.head))

  const trainer = new AveragedPerceptronTrainer()
  const order = trainSentences.map((_, i) => i)
  const rng = options.seed !== undefined ? mulberry32(options.seed) : Math.random

  let bestEpoch = -1
  let bestDevUAS = -1
  let bestSnapshot: LinearModelData = { bias: 0, weights: {} }

  for (let epoch = 0; epoch < options.epochs; epoch++) {
    shuffle(order, rng)
    for (const si of order) {
      const sentence = trainSentences[si]!
      for (const ex of sentence.examples) trainer.observe(ex.features, ex.label)
    }

    const snapshot = trainer.snapshot()
    const model = new LinearModel(snapshot)
    const predicted = devAllBunsetsu.map((b) => decodeShiftReduce(b, model, options.surfaceFilter))
    const uas = computeUAS(predicted, devAllGoldHeads)

    if (uas > bestDevUAS) {
      bestDevUAS = uas
      bestEpoch = epoch
      bestSnapshot = snapshot
    }
  }

  const { threshold: pruneThreshold, uas: prunedDevUAS } = selectPruneThreshold(
    bestSnapshot,
    devAllBunsetsu,
    devAllGoldHeads,
    bestDevUAS,
    options.surfaceFilter,
  )
  const finalModel = roundWeights(pruneLowWeights(bestSnapshot, pruneThreshold), 3)
  const json = JSON.stringify(finalModel)
  await mkdir(path.dirname(modelOutPath), { recursive: true })
  await writeFile(modelOutPath, json, 'utf-8')

  return {
    trainSentences: trainSentences.length,
    trainOracleDiscard,
    devSentences: devAllBunsetsu.length,
    devOracleDiscard,
    bestEpoch,
    bestDevUAS,
    pruneThreshold,
    prunedDevUAS,
    modelBytes: Buffer.byteLength(json, 'utf-8'),
  }
}

async function main(): Promise<void> {
  const root = path.dirname(fileURLToPath(import.meta.url))
  const dataDir = path.join(root, 'data')
  const modelOutPath = path.join(path.dirname(root), 'model', 'model.json')

  const report = await train(dataDir, modelOutPath)

  console.log(
    `train: ${report.trainSentences} sentences (${report.trainOracleDiscard.total} oracle-inconsistent discarded: ` +
      `${report.trainOracleDiscard.nonProjective} non-projective, ${report.trainOracleDiscard.unexplained} unexplained)`,
  )
  console.log(
    `dev:   ${report.devSentences} sentences (${report.devOracleDiscard.total} oracle-inconsistent discarded: ` +
      `${report.devOracleDiscard.nonProjective} non-projective, ${report.devOracleDiscard.unexplained} unexplained)`,
  )
  console.log(`best epoch: ${report.bestEpoch} (dev UAS ${(report.bestDevUAS * 100).toFixed(2)}%)`)
  console.log(
    `pruned (threshold=${report.pruneThreshold}): dev UAS ${(report.prunedDevUAS * 100).toFixed(2)}%`,
  )
  console.log(`model.json: ${report.modelBytes} bytes`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
}
