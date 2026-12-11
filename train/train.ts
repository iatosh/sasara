import { mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import {
  extractFeatureParts,
  type FeatureOptions,
  type FeatureParts,
  pairKey,
  PartialTree,
  type SurfaceFilter,
} from '../src/features.js'
import { decodeHeads } from '../src/inference.js'
import {
  type DecoderKind,
  encodeHashedModel,
  type HashedModelData,
  hashedModelToJSON,
  hashFeatureParts,
  type LinearModelData,
  type ScoringModel,
} from '../src/model.js'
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
/** モデルのデコーダ・素性設定に従って係り先を推論する(名前は互換のため残している)。 */
export function decodeShiftReduce(
  bunsetsu: readonly Bunsetsu[],
  model: ScoringModel,
  surfaceFilter?: SurfaceFilter,
): Array<number | null> {
  return decodeHeads(bunsetsu, model, surfaceFilter)
}

/** align.ts の結果を、素性抽出・シフトリデュースが要求する src/types.ts の Bunsetsu[] 形式に変換する。 */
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


export interface OracleDiscardBreakdown {
  total: number
  /** gold tree already violates right-attachment/projectivity (validateParse fails) - expected, safe to discard. */
  nonProjective: number
  /** validateParse passes but the shift-reduce reconstruction still disagrees with gold - indicates an oracle bug. */
  unexplained: number
}

/**
 * 素性文字列を重み配列の位置に写す。exact は文字列ごとに1つの位置(学習後に文字列キーの
 * JSON へ書き出せる)、hashed は fnv1a & mask (衝突ごと学習する)。
 */
interface Indexer {
  /** insert=false のとき、未知の素性は結果に含めない(exact のみ)。 */
  ids(parts: FeatureParts, insert: boolean): number[]
  size(): number
}

const PAIR_RADIX = 2 ** 26

class ExactIndexer implements Indexer {
  readonly singles = new Map<string, number>()
  readonly pairs = new Map<number, number>()
  private count = 0

  constructor(private readonly allPairs: boolean) {}

  private single(f: string, insert: boolean): number {
    let id = this.singles.get(f)
    if (id === undefined) {
      if (!insert) return -1
      id = this.count++
      this.singles.set(f, id)
    }
    return id
  }

  ids(parts: FeatureParts, insert: boolean): number[] {
    const out: number[] = []
    const firstIds: number[] = []
    for (const f of parts.first) {
      const id = this.single(f, insert)
      firstIds.push(id)
      if (id >= 0) out.push(id)
    }
    for (const f of parts.conj) {
      const id = this.single(f, insert)
      if (id >= 0) out.push(id)
    }
    if (this.allPairs) {
      const n = firstIds.length
      for (let i = 0; i < n; i++) {
        const a = firstIds[i]!
        if (a < 0) continue
        for (let j = i + 1; j < n; j++) {
          const b = firstIds[j]!
          if (b < 0) continue
          const key = a * PAIR_RADIX + b
          let id = this.pairs.get(key)
          if (id === undefined) {
            if (!insert) continue
            id = this.count++
            if (id >= PAIR_RADIX) throw new Error('too many features for the exact indexer')
            this.pairs.set(key, id)
          }
          out.push(id)
        }
      }
    }
    return out
  }

  size(): number {
    return this.count
  }

  /** 位置ごとの重みを、文字列キーの重み表に戻す(0 は書かない)。 */
  toRecord(weights: Float64Array): Record<string, number> {
    const record: Record<string, number> = {}
    const names: string[] = new Array(this.count)
    for (const [name, id] of this.singles) {
      names[id] = name
      const w = weights[id]!
      if (w !== 0) record[name] = w
    }
    for (const [key, id] of this.pairs) {
      const w = weights[id]!
      if (w === 0) continue
      const a = Math.floor(key / PAIR_RADIX)
      const b = key - a * PAIR_RADIX
      record[pairKey(names[a]!, names[b]!)] = w
    }
    return record
  }
}

class HashedIndexer implements Indexer {
  private readonly mask: number

  constructor(
    readonly bits: number,
    private readonly allPairs: boolean,
  ) {
    this.mask = 2 ** bits - 1
  }

  ids(parts: FeatureParts): number[] {
    return hashFeatureParts(parts, this.allPairs, this.mask)
  }

  size(): number {
    return this.mask + 1
  }
}

/** 遅延更新つきの平均化パーセプトロンの重み。 */
class AveragedWeights {
  readonly w: Float64Array
  private readonly totals: Float64Array
  private readonly last: Int32Array
  bias = 0
  private totalBias = 0
  private lastBias = 0
  step = 0

  constructor(size: number) {
    this.w = new Float64Array(size)
    this.totals = new Float64Array(size)
    this.last = new Int32Array(size)
  }

  score(ids: Int32Array): number {
    const w = this.w
    let s = this.bias
    for (let i = 0; i < ids.length; i++) s += w[ids[i]!]!
    return s
  }

  update(ids: Int32Array, delta: number): void {
    const { w, totals, last } = this
    const step = this.step
    for (let i = 0; i < ids.length; i++) {
      const id = ids[i]!
      totals[id] = totals[id]! + w[id]! * (step - last[id]!)
      last[id] = step
      w[id] = w[id]! + delta
    }
  }

  updateBias(delta: number): void {
    this.totalBias += this.bias * (this.step - this.lastBias)
    this.lastBias = this.step
    this.bias += delta
  }

  /** その時点までの平均化重みのスナップショット（内部状態は変更しない）。 */
  averaged(): { bias: number; weights: Float64Array } {
    const n = this.w.length
    const weights = new Float64Array(n)
    if (this.step === 0) return { bias: 0, weights }
    for (let id = 0; id < n; id++) {
      weights[id] = (this.totals[id]! + this.w[id]! * (this.step - this.last[id]!)) / this.step
    }
    const totalBias = this.totalBias + this.bias * (this.step - this.lastBias)
    return { bias: totalBias / this.step, weights }
  }
}

interface Snapshot {
  bias: number
  weights: Float64Array
}

/** 学習中・刈り込み中の重みを、デコーダから見える ScoringModel にする。 */
function snapshotModel(
  snapshot: Snapshot,
  indexer: Indexer,
  features: FeatureOptions,
  decoder: DecoderKind,
  scale = 1,
): ScoringModel {
  const { weights, bias } = snapshot
  return {
    features,
    decoder,
    score(parts: FeatureParts): number {
      const ids = indexer.ids(parts, false)
      let s = 0
      for (let i = 0; i < ids.length; i++) s += weights[ids[i]!]!
      return bias + s * scale
    },
    probability: () => Number.NaN,
  }
}

interface BinaryExample {
  ids: Int32Array
  label: boolean
}

interface RankingExample {
  candidates: Int32Array[]
  gold: number
}

/** 素性を位置の配列にした学習データ。シードによらないので、シードを変えて使い回せる。 */
export interface PreparedTraining {
  options: ResolvedOptions
  indexer: Indexer
  binary: BinaryExample[][]
  ranking: RankingExample[][]
  trainSentences: number
  trainOracleDiscard: OracleDiscardBreakdown
  /** 1判定あたりの素性数の平均(対を含む)。 */
  featuresPerDecision: number
}

interface ResolvedOptions {
  epochs: number
  surfaceFilter?: SurfaceFilter
  features: FeatureOptions
  decoder: DecoderKind
  hashBits?: number
}

/**
 * 候補ランキングの教師データ。係り元を後ろから順に処理し、正解木をたどって候補列を作る
 * (decodeRanking と同じ順序・同じ部分木状態)。候補が1つの係り元は学習に使わない。
 */
export function deriveRankingExamples(
  gold: readonly Bunsetsu[],
): Array<{ depIndex: number; candidates: number[]; gold: number }> {
  const out: Array<{ depIndex: number; candidates: number[]; gold: number }> = []
  for (let dep = gold.length - 2; dep >= 0; dep--) {
    const candidates: number[] = []
    let c: number | null = dep + 1
    while (c !== null && c !== undefined) {
      candidates.push(c)
      c = gold[c]?.head ?? null
    }
    out.push({ depIndex: dep, candidates, gold: candidates.indexOf(gold[dep]?.head ?? -1) })
  }
  return out
}

export function prepareTraining(
  golds: readonly Bunsetsu[][],
  options: TrainOptions,
): PreparedTraining {
  const resolved: ResolvedOptions = {
    epochs: options.epochs,
    surfaceFilter: options.surfaceFilter,
    features: options.features ?? {},
    decoder: options.decoder ?? 'shift-reduce',
    hashBits: options.hashBits,
  }
  const allPairs = resolved.features.allPairs === true
  const indexer: Indexer =
    resolved.hashBits !== undefined
      ? new HashedIndexer(resolved.hashBits, allPairs)
      : new ExactIndexer(allPairs)
  const binary: BinaryExample[][] = []
  const ranking: RankingExample[][] = []
  const discard: OracleDiscardBreakdown = { total: 0, nonProjective: 0, unexplained: 0 }
  let decisions = 0
  let featureCount = 0
  const idsOf = (bunsetsu: readonly Bunsetsu[], dep: number, head: number, tree: PartialTree) => {
    const ids = Int32Array.from(
      indexer.ids(
        extractFeatureParts(bunsetsu, dep, head, tree, resolved.surfaceFilter, resolved.features),
        true,
      ),
    )
    decisions++
    featureCount += ids.length
    return ids
  }

  for (const bunsetsu of golds) {
    if (resolved.decoder === 'ranking') {
      if (!validateParse(bunsetsu)) {
        discard.total++
        discard.nonProjective++
        continue
      }
      const tree = new PartialTree()
      const examples: RankingExample[] = []
      for (const ex of deriveRankingExamples(bunsetsu)) {
        if (ex.candidates.length > 1) {
          examples.push({
            candidates: ex.candidates.map((c) => idsOf(bunsetsu, ex.depIndex, c, tree)),
            gold: ex.gold,
          })
        }
        tree.record(bunsetsu, ex.depIndex, ex.candidates[ex.gold]!)
      }
      ranking.push(examples)
      continue
    }

    const { examples, consistent } = deriveOracleExamples(bunsetsu)
    if (!consistent) {
      discard.total++
      if (validateParse(bunsetsu)) discard.unexplained++
      else discard.nonProjective++
      continue
    }
    // examples は単一のシフトリデュース走査で決定順に記録されているため、label=trueの
    // 箇所でのみ部分木状態を更新しながら順に再生すると、素性抽出時点の部分木状態が
    // オラクル導出中に実際観測されたものと一致する。
    const tree = new PartialTree()
    binary.push(
      examples.map((ex) => {
        const ids = idsOf(bunsetsu, ex.depIndex, ex.headIndex, tree)
        if (ex.label) tree.record(bunsetsu, ex.depIndex, ex.headIndex)
        return { ids, label: ex.label }
      }),
    )
  }

  return {
    options: resolved,
    indexer,
    binary,
    ranking,
    trainSentences: resolved.decoder === 'ranking' ? ranking.length : binary.length,
    trainOracleDiscard: discard,
    featuresPerDecision: decisions === 0 ? 0 : featureCount / decisions,
  }
}

const PRUNE_THRESHOLD_CANDIDATES = [0, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 3, 5, 8, 12, 20]
const PRUNE_UAS_TOLERANCE = 0.002
/** Int8 量子化で ±127 に当てる |重み| の分位。dev で選ぶ。 */
const QUANTIZE_CLIP_QUANTILES = [1, 0.9999, 0.999, 0.99]

export interface DevSet {
  bunsetsu: Bunsetsu[][]
  goldHeads: Array<Array<number | null>>
}

export interface FitResult {
  /** 文字列キーの JSON モデル(hashBits 未指定時)。 */
  linear?: LinearModelData
  /** ハッシュ版モデル(hashBits 指定時)。 */
  hashed?: HashedModelData
  bestEpoch: number
  bestDevUAS: number
  pruneThreshold: number
  /** 書き出したモデルと同じ重み(刈り込み・量子化後)での dev UAS。surfaceFilter つき。 */
  prunedDevUAS: number
  /** 0 でない重みの数。 */
  nonZeroWeights: number
}

function devUAS(model: ScoringModel, dev: DevSet, surfaceFilter?: SurfaceFilter): number {
  const predicted = dev.bunsetsu.map((b) => decodeHeads(b, model, surfaceFilter))
  return computeUAS(predicted, dev.goldHeads)
}

export function fitPrepared(prepared: PreparedTraining, dev: DevSet, seed?: number): FitResult {
  const { options, indexer } = prepared
  const { features, decoder, surfaceFilter } = options
  const weights = new AveragedWeights(indexer.size())
  const isRanking = decoder === 'ranking'
  const sentenceCount = isRanking ? prepared.ranking.length : prepared.binary.length
  const order = Array.from({ length: sentenceCount }, (_, i) => i)
  const rng = seed !== undefined ? mulberry32(seed) : Math.random

  let bestEpoch = -1
  let bestDevUAS = -1
  let best: Snapshot = { bias: 0, weights: new Float64Array(indexer.size()) }

  for (let epoch = 0; epoch < options.epochs; epoch++) {
    shuffle(order, rng)
    for (const si of order) {
      if (isRanking) {
        for (const ex of prepared.ranking[si]!) {
          weights.step++
          let predicted = 0
          let bestScore = Number.NEGATIVE_INFINITY
          for (let c = 0; c < ex.candidates.length; c++) {
            const s = weights.score(ex.candidates[c]!)
            if (s > bestScore) {
              bestScore = s
              predicted = c
            }
          }
          if (predicted !== ex.gold) {
            weights.update(ex.candidates[ex.gold]!, 1)
            weights.update(ex.candidates[predicted]!, -1)
          }
        }
      } else {
        for (const ex of prepared.binary[si]!) {
          weights.step++
          const y = ex.label ? 1 : -1
          const predicted = weights.score(ex.ids) > 0 ? 1 : -1
          if (predicted !== y) {
            weights.updateBias(y)
            weights.update(ex.ids, y)
          }
        }
      }
    }

    const snapshot = weights.averaged()
    const uas = devUAS(snapshotModel(snapshot, indexer, features, decoder), dev, surfaceFilter)
    if (uas > bestDevUAS) {
      bestDevUAS = uas
      bestEpoch = epoch
      best = snapshot
    }
  }

  if (indexer instanceof HashedIndexer) {
    // ハッシュ版: 刈り込みはしない(表の大きさは固定)。Int8 に量子化し、切り詰め位置を dev で選ぶ。
    const sorted = Float64Array.from(best.weights, Math.abs).sort()
    let chosen: { uas: number; table: Int8Array; scale: number } | undefined
    for (const q of QUANTIZE_CLIP_QUANTILES) {
      const clip = sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))]!
      if (clip === 0) continue
      const scale = clip / 127
      const table = new Int8Array(best.weights.length)
      for (let i = 0; i < table.length; i++) {
        table[i] = Math.max(-127, Math.min(127, Math.round(best.weights[i]! / scale)))
      }
      const quantized: Snapshot = { bias: best.bias, weights: Float64Array.from(table) }
      const uas = devUAS(snapshotModel(quantized, indexer, features, decoder, scale), dev, surfaceFilter)
      if (chosen === undefined || uas > chosen.uas) chosen = { uas, table, scale }
    }
    if (chosen === undefined) throw new Error('the trained model has no non-zero weight')
    const hashed: HashedModelData = {
      bias: chosen.scale === 0 ? 0 : best.bias,
      bits: indexer.bits,
      scale: chosen.scale,
      table: chosen.table,
      features,
      decoder,
    }
    return {
      hashed,
      bestEpoch,
      bestDevUAS,
      pruneThreshold: 0,
      prunedDevUAS: chosen.uas,
      nonZeroWeights: chosen.table.reduce((n, w) => n + (w !== 0 ? 1 : 0), 0),
    }
  }

  // 文字列キー版: devでのUAS低下がPRUNE_UAS_TOLERANCE以下に収まる範囲で、モデルサイズを
  // 最も削れる(最大の)刈り込み閾値を選び、小数3桁に丸める。
  const prune = (threshold: number): Snapshot => ({
    bias: best.bias,
    weights: best.weights.map((w) => (Math.abs(w) >= threshold ? w : 0)),
  })
  let pruneThreshold = 0
  let prunedDevUAS = bestDevUAS
  for (const threshold of PRUNE_THRESHOLD_CANDIDATES) {
    const uas = devUAS(snapshotModel(prune(threshold), indexer, features, decoder), dev, surfaceFilter)
    if (bestDevUAS - uas <= PRUNE_UAS_TOLERANCE) {
      pruneThreshold = threshold
      prunedDevUAS = uas
    }
  }
  const rounded = prune(pruneThreshold).weights.map((w) => Math.round(w * 1000) / 1000)
  const record = (indexer as ExactIndexer).toRecord(rounded)
  const linear: LinearModelData = { bias: Math.round(best.bias * 1000) / 1000, weights: record }
  if (Object.keys(features).length > 0) linear.features = features
  if (decoder !== 'shift-reduce') linear.decoder = decoder
  return {
    linear,
    bestEpoch,
    bestDevUAS,
    pruneThreshold,
    prunedDevUAS,
    nonZeroWeights: Object.keys(record).length,
  }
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
  /** 追加の素性グループ(既定はすべて off = 従来の素性)。 */
  features?: FeatureOptions
  /** デコーダ(既定は 'shift-reduce')。'ranking' は構造化パーセプトロンで学習する。 */
  decoder?: DecoderKind
  /** 指定すると 2^hashBits の表にハッシュした空間で学習し、Int8 量子化したバイナリを書き出す。 */
  hashBits?: number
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

/** 学習結果を、出荷形式(文字列キーの JSON、またはハッシュ版バイナリ)のバイト列にする。 */
export function serializeFit(fit: FitResult, format: 'binary' | 'json' = 'binary'): Uint8Array {
  if (fit.hashed) {
    if (format === 'json') {
      return new TextEncoder().encode(JSON.stringify(hashedModelToJSON(fit.hashed)))
    }
    return encodeHashedModel(fit.hashed)
  }
  return new TextEncoder().encode(JSON.stringify(fit.linear))
}

export async function loadAlignedGold(conlluPath: string): Promise<Bunsetsu[][]> {
  const source = await readFile(conlluPath, 'utf-8')
  const golds = parseConlluGold(source)
  const { sentences } = await alignAll(golds)
  return sentences.map((s) => alignedToBunsetsu(s, 'gold'))
}


export async function loadDevSet(dataDir: string): Promise<DevSet> {
  // The full aligned dev set, oracle-consistent or not, matching evaluate.ts's
  // full-population convention: decoding does not require oracle consistency.
  const bunsetsu = await loadAlignedGold(path.join(dataDir, 'ja_gsd-ud-dev.conllu'))
  return { bunsetsu, goldHeads: bunsetsu.map((s) => s.map((b) => b.head)) }
}

export async function train(
  dataDir: string,
  modelOutPath: string,
  options: TrainOptions = { epochs: 20 },
): Promise<TrainReport> {
  const trainGold =
    options.trainGoldOverride ??
    (await loadAlignedGold(path.join(dataDir, 'ja_gsd-ud-train.conllu')))
  const dev = await loadDevSet(dataDir)

  // devOracleDiscard is reported for visibility only: every UAS here uses the whole dev set.
  const devOracleDiscard: OracleDiscardBreakdown = { total: 0, nonProjective: 0, unexplained: 0 }
  for (const bunsetsu of dev.bunsetsu) {
    if (deriveOracleExamples(bunsetsu).consistent) continue
    devOracleDiscard.total++
    if (validateParse(bunsetsu)) devOracleDiscard.unexplained++
    else devOracleDiscard.nonProjective++
  }

  const prepared = prepareTraining(trainGold, options)
  const fit = fitPrepared(prepared, dev, options.seed)
  // ハッシュ版は、拡張子が .json なら重み表を base64 にした JSON、それ以外はバイナリで書く。
  const bytes = serializeFit(fit, modelOutPath.endsWith('.json') ? 'json' : 'binary')
  await mkdir(path.dirname(modelOutPath), { recursive: true })
  await writeFile(modelOutPath, bytes)

  return {
    trainSentences: prepared.trainSentences,
    trainOracleDiscard: prepared.trainOracleDiscard,
    devSentences: dev.bunsetsu.length,
    devOracleDiscard,
    bestEpoch: fit.bestEpoch,
    bestDevUAS: fit.bestDevUAS,
    pruneThreshold: fit.pruneThreshold,
    prunedDevUAS: fit.prunedDevUAS,
    modelBytes: bytes.length,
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
