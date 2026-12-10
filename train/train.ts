import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractFeatures, PartialTree, type SurfaceFilter } from '../src/features.js'
import { LinearModel, type LinearModelData } from '../src/model.js'
import { runShiftReduce, validateParse } from '../src/parser.js'
import type { Bunsetsu } from '../src/types.js'
import { alignedToBunsetsu } from './align.js'
import { formatGoldCorpusStats, type GoldCorpusStats, loadGoldCorpus } from './corpus.js'

export { alignedToBunsetsu }

export interface OracleExample {
  depIndex: number
  headIndex: number
  label: boolean
}

export interface OracleResult {
  examples: OracleExample[]
  consistent: boolean
}

/**
 * 正解文節木からシフトリデュースの教師系列(各判定点での係る/係らない)を導出する。
 * 正解木が後方係り・非交差でなければ再構成した木が正解と一致せず consistent=false になる。
 */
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

/** モデルのスコアで判定しながらシフトリデュースを実行し、係り先を推論する。 */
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

/** rootを除く係り先の正解率(UAS)。 */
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
  /** gold tree already violates right-attachment/projectivity (validateParse fails) - expected, safe to discard. */
  nonProjective: number
  /** validateParse passes but the shift-reduce reconstruction still disagrees with gold - indicates an oracle bug. */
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
    // examples は単一のシフトリデュース走査で決定順に記録されているため、label=trueの
    // 箇所でのみ部分木状態を更新しながら順に再生すると、素性抽出時点の部分木状態が
    // オラクル導出中に実際観測されたものと一致する。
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

/** mulberry32: tiny seedable PRNG, for reproducible shuffle() when TrainOptions.seed is set. */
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

  /** その時点までの平均化重みのスナップショット（内部状態は変更しない）。 */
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

/** 重みを指定桁数に丸め、丸めでゼロになった素性は削除する(モデルサイズ削減)。 */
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

export interface PruneCandidate {
  threshold: number
  /** この閾値で刈り込んだモデルの dev UAS。 */
  uas: number
  /** この閾値で刈り込み、丸めたモデルの JSON のバイト数。 */
  bytes: number
}

/**
 * devでのUAS低下がPRUNE_UAS_TOLERANCE以下に収まる範囲で、モデルサイズを最も削れる
 * (最大の)刈り込み閾値を選ぶ。maxBytes を渡した場合、そのモデルが上限を超えるなら、
 * 上限に収まる最小の閾値まで刈り込みを強める。candidates は閾値の昇順。
 */
export function choosePruneThreshold(
  candidates: readonly PruneCandidate[],
  unprunedUAS: number,
  maxBytes?: number,
): PruneCandidate {
  let best = candidates[0]
  for (const candidate of candidates) {
    if (unprunedUAS - candidate.uas <= PRUNE_UAS_TOLERANCE) best = candidate
  }
  if (best === undefined) throw new Error('no pruning candidates')
  if (maxBytes === undefined || best.bytes <= maxBytes) return best

  const fitting = candidates.find((c) => c.threshold > best.threshold && c.bytes <= maxBytes)
  if (fitting === undefined) {
    throw new Error(`no pruning threshold brings the model within the budget of ${maxBytes} bytes`)
  }
  return fitting
}

function selectPruneThreshold(
  snapshot: LinearModelData,
  devBunsetsu: readonly Bunsetsu[][],
  devGoldHeads: ReadonlyArray<ReadonlyArray<number | null>>,
  unprunedUAS: number,
  surfaceFilter?: SurfaceFilter,
  maxBytes?: number,
): PruneCandidate {
  const candidates = PRUNE_THRESHOLD_CANDIDATES.map((threshold) => {
    const pruned = pruneLowWeights(snapshot, threshold)
    const model = new LinearModel(pruned)
    const predicted = devBunsetsu.map((b) => decodeShiftReduce(b, model, surfaceFilter))
    return {
      threshold,
      uas: computeUAS(predicted, devGoldHeads),
      bytes: Buffer.byteLength(JSON.stringify(roundWeights(pruned, 3)), 'utf-8'),
    }
  })
  return choosePruneThreshold(candidates, unprunedUAS, maxBytes)
}

export interface TrainOptions {
  epochs: number
  /** 表層形素性フィルタ(過適合対策の実験用)。未指定なら現状通り素通し。 */
  surfaceFilter?: SurfaceFilter
  /** エポックごとのシャッフルを再現可能にするシード。未指定なら現状通り Math.random()。 */
  seed?: number
  /**
   * 学習データを差し替える(デフォルトは dataDir 内の ja_gsd-ud-train.conllu を読み込む)。
   * 訓練データ構成の実験(例: 他コーパスを混ぜた場合の比較)用フック。dev による
   * epoch選択・pruning閾値選択は常に dataDir の ja_gsd-ud-dev.conllu を使う(このフックの
   * 対象外)。
   */
  trainGoldOverride?: Bunsetsu[][]
  /**
   * 書き出すモデル(JSON)のバイト数の上限。devのUAS許容幅で選んだ刈り込みでは超える場合に、
   * 収まるところまで刈り込みを強める。未指定なら上限なし（従来通り）。
   */
  maxModelBytes?: number
}

export interface TrainReport {
  trainSentences: number
  /** 学習データの変換の集計。trainGoldOverride を渡した場合は無い。 */
  trainGoldStats?: GoldCorpusStats
  trainOracleDiscard: OracleDiscardBreakdown
  devSentences: number
  devGoldStats: GoldCorpusStats
  devOracleDiscard: OracleDiscardBreakdown
  bestEpoch: number
  bestDevUAS: number
  pruneThreshold: number
  prunedDevUAS: number
  modelBytes: number
}

/** 変換済みの正解（corpus.ts）を、係り先つきの Bunsetsu[] として読む。 */
export async function loadAlignedGold(conlluPath: string): Promise<Bunsetsu[][]> {
  const { sentences } = await loadGoldCorpus(conlluPath)
  return sentences.map((s) => alignedToBunsetsu(s, 'gold'))
}

export async function train(
  dataDir: string,
  modelOutPath: string,
  options: TrainOptions = { epochs: 20 },
): Promise<TrainReport> {
  const trainCorpus =
    options.trainGoldOverride === undefined
      ? await loadGoldCorpus(path.join(dataDir, 'ja_gsd-ud-train.conllu'))
      : undefined
  const trainGold =
    options.trainGoldOverride ??
    (trainCorpus?.sentences ?? []).map((s) => alignedToBunsetsu(s, 'gold'))

  const devCorpus = await loadGoldCorpus(path.join(dataDir, 'ja_gsd-ud-dev.conllu'))

  const { sentences: trainSentences, discardBreakdown: trainOracleDiscard } = buildTrainingSentences(
    trainGold,
    options.surfaceFilter,
  )
  // Every sentence loadGoldCorpus returns passes validateParse, so the oracle reproduces its
  // tree and the discard counts below are expected to be 0. They stay as a check on the oracle
  // (and on trainGoldOverride, which can carry anything). Dev UAS (bestDevUAS, pruning threshold
  // selection, prunedDevUAS) is measured on the same converted dev set evaluate.ts uses.
  const devAllBunsetsu = devCorpus.sentences.map((s) => alignedToBunsetsu(s, 'gold'))
  const { discardBreakdown: devOracleDiscard } = buildTrainingSentences(devAllBunsetsu)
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
    options.maxModelBytes,
  )
  const finalModel = roundWeights(pruneLowWeights(bestSnapshot, pruneThreshold), 3)
  const json = JSON.stringify(finalModel)
  await mkdir(path.dirname(modelOutPath), { recursive: true })
  await writeFile(modelOutPath, json, 'utf-8')

  return {
    trainSentences: trainSentences.length,
    ...(trainCorpus ? { trainGoldStats: trainCorpus.stats } : {}),
    trainOracleDiscard,
    devSentences: devAllBunsetsu.length,
    devGoldStats: devCorpus.stats,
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

  if (report.trainGoldStats) console.log(formatGoldCorpusStats('GSD train', report.trainGoldStats))
  console.log(formatGoldCorpusStats('GSD dev', report.devGoldStats))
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
