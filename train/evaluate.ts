import { tokenize } from 'kuromojin'
import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { chunk } from '../src/chunker.js'
import { chunkWithModel } from '../src/chunker-model.js'
import { loadParser, parseWithModel } from '../src/inference.js'
import { LinearModel } from '../src/model.js'
import { parseRuleBased } from '../src/parser.js'
import type { Bunsetsu, KuromojiToken } from '../src/types.js'
import { alignAll } from './align.js'
import { type GoldSentence, parseConlluGold } from './gold.js'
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

/** 文字オフセットの範囲 [start, end) と係り先の index で表した文節。 */
export interface SpanBunsetsu {
  start: number
  end: number
  head: number | null
}

export interface EndToEndCounts {
  /** 係り元・係り先の範囲がともに正解の文節と一致し、正解でもその係り先に係る依存の数。 */
  correct: number
  /** 予測した root 以外の文節の数。 */
  predicted: number
  /** 正解の root 以外の文節の数。 */
  gold: number
}

/** チャンク済みの文節を、元テキスト上の文字範囲に変換する（train/align.ts の tokenBounds と同じ規約）。 */
export function bunsetsuSpans(bunsetsu: readonly Bunsetsu[]): SpanBunsetsu[] {
  return bunsetsu.map((b) => {
    const first = b.tokens[0]
    const last = b.tokens[b.tokens.length - 1]
    if (first === undefined || last === undefined) {
      throw new Error(`bunsetsu ${b.index} has no tokens`)
    }
    return {
      start: first.word_position - 1,
      end: last.word_position - 1 + last.surface_form.length,
      head: b.head,
    }
  })
}

/**
 * 自動チャンク＋解析の結果を、文字範囲で正解と突き合わせる。トークン整列が要らないので、
 * alignAll が捨てる文もそのまま採点できる。
 */
export function countEndToEnd(
  predicted: readonly SpanBunsetsu[],
  gold: readonly SpanBunsetsu[],
): EndToEndCounts {
  const key = (b: SpanBunsetsu): string => `${b.start}:${b.end}`
  const goldHeadKey = new Map<string, string>()
  for (const g of gold) {
    const head = g.head === null ? undefined : gold[g.head]
    if (head !== undefined) goldHeadKey.set(key(g), key(head))
  }

  let correct = 0
  let predictedCount = 0
  for (const p of predicted) {
    const head = p.head === null ? undefined : predicted[p.head]
    if (head === undefined) continue
    predictedCount++
    if (goldHeadKey.get(key(p)) === key(head)) correct++
  }

  return { correct, predicted: predictedCount, gold: goldHeadKey.size }
}

/** loadParser() が使うのと同じチャンカー。 */
export function modelChunker(model: LinearModel): Chunker {
  const weights = model.data.chunker
  if (weights === undefined) return chunk
  const chunkerModel = new LinearModel(weights)
  return (tokens) => chunkWithModel(tokens, chunkerModel)
}

async function scoreEndToEnd(
  golds: readonly GoldSentence[],
  model: LinearModel,
  chunker: Chunker,
): Promise<EndToEndReport> {
  const total: EndToEndCounts = { correct: 0, predicted: 0, gold: 0 }
  for (const gold of golds) {
    const tokens = await tokenize(gold.text)
    const parsed = parseWithModel(chunker([...tokens]), model)
    const counts = countEndToEnd(bunsetsuSpans(parsed), gold.bunsetsu)
    total.correct += counts.correct
    total.predicted += counts.predicted
    total.gold += counts.gold
  }
  const precision = total.predicted === 0 ? 0 : total.correct / total.predicted
  const recall = total.gold === 0 ? 0 : total.correct / total.gold
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall)
  return { sentences: golds.length, precision, recall, f1 }
}

/** 1回の計測につき全文を1周する。runs 周ぶんの秒数から平均と標準偏差を出す。 */
export interface SpeedStat {
  runs: number
  sentencesPerSecond: number
  /** sentencesPerSecond の標本標準偏差（runs < 2 のときは 0）。 */
  sentencesPerSecondStdev: number
  tokensPerSecond: number
  msPerSentence: number
}

export interface SpeedReport {
  /** 係り先決定のみ（形態素解析・チャンク済みの入力に対する decodeShiftReduce）。 */
  parseOnly: SpeedStat
  /** kuromoji の形態素解析とチャンカーを含む parse() 全体（辞書ロード後）。 */
  endToEnd: SpeedStat
}

/** 自動チャンク→解析の精度。整列で捨てられる文も含む全文で測る。 */
export interface EndToEndReport {
  sentences: number
  /** 正しい依存 / 予測した root 以外の文節。 */
  precision: number
  /** 正しい依存 / 正解の root 以外の文節。 */
  recall: number
  f1: number
}

export interface EvaluateReport {
  /** トークン整列に成功した文の数。UAS と文節境界はこの部分集合で測る。 */
  sentences: number
  tokens: number
  modelUAS: number
  baselineUAS: number
  boundaryF1: number
  boundaryPrecision: number
  boundaryRecall: number
  endToEnd: EndToEndReport
  /** speedRuns > 0 のときのみ計測する（既定では計測しない）。 */
  speed?: SpeedReport
}

/** 形態素列を文節に分ける関数。chunk() と同じ形。 */
export type Chunker = (tokens: readonly KuromojiToken[]) => Bunsetsu[]

export interface EvaluateOptions {
  /**
   * 文節境界と end-to-end の採点に使うチャンカー。既定は loadParser() と同じ: モデルに境界分類器が
   * あればそれ、無ければ chunk()。チャンカーの比較実験用。
   */
  chunker?: Chunker
  /** 速度計測の反復回数。0 なら計測しない（既定）。1回だと揺れるので 10 程度を推奨。 */
  speedRuns?: number
}

function summarizeSpeed(
  secondsPerRun: readonly number[],
  sentences: number,
  tokens: number,
): SpeedStat {
  const rates = secondsPerRun.map((s) => sentences / s)
  const mean = rates.reduce((a, b) => a + b, 0) / rates.length
  const variance =
    rates.length < 2
      ? 0
      : rates.reduce((acc, r) => acc + (r - mean) ** 2, 0) / (rates.length - 1)
  const meanSeconds = secondsPerRun.reduce((a, b) => a + b, 0) / secondsPerRun.length
  return {
    runs: secondsPerRun.length,
    sentencesPerSecond: mean,
    sentencesPerSecondStdev: Math.sqrt(variance),
    tokensPerSecond: tokens / meanSeconds,
    msPerSentence: (meanSeconds * 1000) / sentences,
  }
}

async function measureSpeed(
  aligned: Awaited<ReturnType<typeof alignAll>>['sentences'],
  modelPath: string,
  runs: number,
  totalTokens: number,
): Promise<SpeedReport> {
  const blanks = aligned.map((s) => alignedToBunsetsu(s, 'none'))
  const texts = aligned.map((s) => s.tokens.map((t) => t.surface_form).join(''))
  const model = await LinearModel.load(modelPath)
  const parser = await loadParser({ modelPath })

  // parser.parse() 相当を、kuromojin の LRU キャッシュを切って回す。キャッシュを効かせると
  // 2周目以降は形態素解析が丸ごとスキップされ、end-to-end の値が実態から外れる。
  // （kuromojin の型では dicPath が必須だが、実装は省略時に既定の辞書パスを解決する）
  const uncached = { noCacheTokenize: true } as unknown as Parameters<typeof tokenize>[1]
  const parseUncached = async (text: string): Promise<void> => {
    const tokens = await tokenize(text, uncached)
    parser.parseSync(tokens)
  }

  // JIT のウォームアップと kuromoji の辞書ロードを計測から外す。
  for (const blank of blanks) decodeShiftReduce(blank, model)
  for (const text of texts) await parseUncached(text)

  const parseOnlySeconds: number[] = []
  for (let i = 0; i < runs; i++) {
    const start = process.hrtime.bigint()
    for (const blank of blanks) decodeShiftReduce(blank, model)
    parseOnlySeconds.push(Number(process.hrtime.bigint() - start) / 1e9)
  }

  const endToEndSeconds: number[] = []
  for (let i = 0; i < runs; i++) {
    const start = process.hrtime.bigint()
    for (const text of texts) await parseUncached(text)
    endToEndSeconds.push(Number(process.hrtime.bigint() - start) / 1e9)
  }

  return {
    parseOnly: summarizeSpeed(parseOnlySeconds, aligned.length, totalTokens),
    endToEnd: summarizeSpeed(endToEndSeconds, aligned.length, totalTokens),
  }
}

export async function evaluate(
  conlluPath: string,
  modelPath: string,
  options: EvaluateOptions = {},
): Promise<EvaluateReport> {
  const model = await LinearModel.load(modelPath)
  const chunker = options.chunker ?? modelChunker(model)
  const source = await readFile(conlluPath, 'utf-8')
  const golds = parseConlluGold(source)
  const { sentences: aligned } = await alignAll(golds)

  const goldBunsetsuList: Bunsetsu[][] = []
  const modelPredicted: Array<Array<number | null>> = []
  const baselinePredicted: Array<Array<number | null>> = []
  const boundaryCounts: BoundaryCounts = { tp: 0, fp: 0, fn: 0 }
  let totalTokens = 0

  for (const sentence of aligned) {
    const goldBunsetsu = alignedToBunsetsu(sentence, 'gold')
    goldBunsetsuList.push(goldBunsetsu)

    const blank = alignedToBunsetsu(sentence, 'none')
    modelPredicted.push(decodeShiftReduce(blank, model))
    totalTokens += sentence.tokens.length

    baselinePredicted.push(parseRuleBased(blank).map((b) => b.head))

    const predictedChunks = chunker(sentence.tokens)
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

  const endToEnd = await scoreEndToEnd(golds, model, chunker)

  const speedRuns = options.speedRuns ?? 0
  const speed =
    speedRuns > 0 ? await measureSpeed(aligned, modelPath, speedRuns, totalTokens) : undefined

  return {
    sentences: aligned.length,
    tokens: totalTokens,
    modelUAS,
    baselineUAS,
    boundaryF1: f1,
    boundaryPrecision: precision,
    boundaryRecall: recall,
    endToEnd,
    ...(speed ? { speed } : {}),
  }
}

const DEFAULT_SPEED_RUNS = 10

function formatSpeed(label: string, stat: SpeedStat): string {
  return (
    `${label}: ${stat.sentencesPerSecond.toFixed(0)} ± ${stat.sentencesPerSecondStdev.toFixed(0)} sent/s, ` +
    `${stat.tokensPerSecond.toFixed(0)} tok/s, ` +
    `${stat.msPerSentence.toFixed(3)} ms/sent`
  )
}

async function main(): Promise<void> {
  const root = path.dirname(fileURLToPath(import.meta.url))
  const conlluPath = process.argv[2] ?? path.join(root, 'data', 'ja_gsd-ud-test.conllu')
  const modelPath = process.argv[3] ?? path.join(path.dirname(root), 'model', 'model.json')
  const speedRuns = Number(process.env.SPEED_RUNS ?? DEFAULT_SPEED_RUNS)

  const report = await evaluate(conlluPath, modelPath, { speedRuns })

  console.log(`sentences: ${report.sentences}  tokens: ${report.tokens}`)
  console.log(`model UAS:    ${(report.modelUAS * 100).toFixed(2)}%`)
  console.log(`baseline UAS: ${(report.baselineUAS * 100).toFixed(2)}%`)
  console.log(`delta:        ${((report.modelUAS - report.baselineUAS) * 100).toFixed(2)}pt`)
  console.log(
    `bunsetsu boundary F1: ${(report.boundaryF1 * 100).toFixed(2)}% ` +
      `(P=${(report.boundaryPrecision * 100).toFixed(2)}% R=${(report.boundaryRecall * 100).toFixed(2)}%)`,
  )
  console.log(
    `end-to-end F1 (${report.endToEnd.sentences} sentences): ${(report.endToEnd.f1 * 100).toFixed(2)}% ` +
      `(P=${(report.endToEnd.precision * 100).toFixed(2)}% R=${(report.endToEnd.recall * 100).toFixed(2)}%)`,
  )
  if (report.speed) {
    console.log(`speed (mean of ${report.speed.parseOnly.runs} runs):`)
    console.log(`  ${formatSpeed('parse only ', report.speed.parseOnly)}`)
    console.log(`  ${formatSpeed('end-to-end ', report.speed.endToEnd)}`)
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
}
