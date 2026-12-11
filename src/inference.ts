import { tokenize } from 'kuromojin'
import { chunk } from './chunker.js'
import { extractFeatureParts, PartialTree, type SurfaceFilter } from './features.js'
import { decodeRanking, runShiftReduce } from './parser.js'
import { createModel, loadModelFile, type ModelInput, type ScoringModel } from './model.js'
import type { Bunsetsu, KuromojiToken } from './types.js'

/**
 * 各文節の信頼度（モデル使用時のみ）。root は null。
 *
 * probability は |score| を dev set で Platt 較正した P(attach 判定が正しい) で、
 * 実測 AUROC で |score| (0.81-0.82) が margin (0.59-0.60、ほぼ無情報) を大きく上回った
 * ため、公開 API は |score| ベースに一本化している(margin は測定用に
 * train/margin-study.ts に残るが公開しない)。model.json に較正係数(calibration)が
 * 無い場合 probability は NaN になる。
 */
export interface Confidence {
  /** attach 判定のスコア。正で attach、負で shift。forced=true の場合、この値は
   *  実際の attach/shift 判定には使われていない（末尾強制マージのため参考値）。 */
  score: number
  /** |score| を Platt 較正した P(attach 判定が正しい)。較正係数が無いモデルでは NaN。 */
  probability: number
  /** true なら、文末で残ったスタック要素が分類器の判定を経ずに強制的に直前の文節へ
   *  併合された（shift-reduce の末尾処理）。score はこの強制判定には無関係の参考値
   *  であり、通常の attach 判定（forced=false）と同列に信頼度として扱うべきではない
   *  （ただし実測では forced/非forced のエラー率はほぼ同等で、probability の較正
   *  フィットには forced も含めている。詳細は train/ablation-seeded 系の報告を参照）。 */
  forced: boolean
}

/**
 * モデルが学習時に使ったデコーダと素性グループで係り先を決める。学習中の dev 評価・
 * 評価スクリプト・parse() のすべてがこの関数(または confidence 付きの下の関数)を通る。
 */
export function decodeHeads(
  bunsetsu: readonly Bunsetsu[],
  model: ScoringModel,
  surfaceFilter?: SurfaceFilter,
): Array<number | null> {
  const partialTree = new PartialTree()
  const score = (dep: number, head: number): number =>
    model.score(extractFeatureParts(bunsetsu, dep, head, partialTree, surfaceFilter, model.features))
  const record = (dep: number, head: number): void => partialTree.record(bunsetsu, dep, head)
  if (model.decoder === 'ranking') return decodeRanking(bunsetsu.length, score, record)
  return runShiftReduce(bunsetsu.length, (dep, head) => score(dep, head) > 0, record)
}

function decodeWithConfidence(
  bunsetsu: readonly Bunsetsu[],
  model: ScoringModel,
): { heads: Array<number | null>; confidences: Array<Confidence | null> } {
  const partialTree = new PartialTree()
  const confidences: Array<Confidence | null> = new Array(bunsetsu.length).fill(null)
  const score = (dep: number, head: number): number =>
    model.score(extractFeatureParts(bunsetsu, dep, head, partialTree, undefined, model.features))

  if (model.decoder === 'ranking') {
    const heads = decodeRanking(bunsetsu.length, score, (dep, head, margin) => {
      // 候補が1つしかない(直後が根)場合は比較対象が無く、分類器の判定を経ていない。
      const forced = margin === Number.POSITIVE_INFINITY
      const s = forced ? 0 : margin
      confidences[dep] = { score: s, probability: model.probability(s), forced }
      partialTree.record(bunsetsu, dep, head)
    })
    return { heads, confidences }
  }

  const heads = runShiftReduce(
    bunsetsu.length,
    (dep, head) => {
      const s = score(dep, head)
      const attach = s > 0
      if (attach) {
        confidences[dep] = { score: s, probability: model.probability(Math.abs(s)), forced: false }
      }
      return attach
    },
    (dep, head) => {
      // 通常の attach 判定 (decide()=true) を経ずにここへ来た = 文末強制マージ。
      // decide() は呼ばれていないので confidences[dep] はまだ null のまま。
      // record 前の部分木状態でスコアリングし、decide() と同じ条件で算出する。
      if (confidences[dep] === null) {
        const s = score(dep, head)
        confidences[dep] = { score: s, probability: model.probability(Math.abs(s)), forced: true }
      }
      partialTree.record(bunsetsu, dep, head)
    },
  )

  return { heads, confidences }
}

/** 学習済み線形モデルで係り受けを解析する。bunsetsu は1文分を想定（複数文は非対応）。 */
export function parseWithModel(
  bunsetsu: readonly Bunsetsu[],
  model: ScoringModel,
  confidence = false,
): Bunsetsu[] {
  if (confidence) {
    const { heads, confidences } = decodeWithConfidence(bunsetsu, model)
    return bunsetsu.map((b, i) => ({
      ...b,
      head: heads[i] ?? null,
      confidence: confidences[i] ?? null,
    }))
  }
  const heads = decodeHeads(bunsetsu, model)
  return bunsetsu.map((b, i) => ({ ...b, head: heads[i] ?? null }))
}

export interface ParserOptions {
  /** node:fs/promises でファイルから読み込む(Node専用)。model と併用時は model を優先。 */
  modelPath?: string
  /**
   * パース済みのモデルJSONを直接渡す。ブラウザ等ファイルシステムが無い環境では
   * こちらを使う（例: `fetch('/assets/model.json').then(r => r.json())`）。
   * modelPath と両方省略した場合は同梱の model/model.json を自動解決して使う(Node)。
   * 自動解決できない環境(ブラウザ等)ではエラーを投げる - ルールベース解析への
   * 黙ったフォールバックはしない。
   */
  model?: ModelInput
  confidence?: boolean
  /** kuromoji 辞書ファイルの場所（ブラウザ環境等、Node のデフォルト探索が使えない
   *  場合に指定する）。kuromojin の tokenize() にそのまま渡す。 */
  dicPath?: string
}

export interface Parser {
  /** text は1文を想定（複数文のドキュメント入力・文分割は対象外。呼び出し側で文分割すること）。 */
  parse(text: string, confidence?: boolean): Promise<Bunsetsu[]>
  parseSync(tokens: readonly KuromojiToken[], confidence?: boolean): Bunsetsu[]
}

/**
 * model/modelPath 未指定時、同梱の model/model.json を node:fs/promises + このモジュール
 * からの相対パスで解決する(dist/にビルドされてもmodel/はdist/の兄弟ディレクトリなので
 * '../model/model.json' で届く)。ブラウザ等 fs もこの相対パスも使えない環境では、原因を
 * 特定できるエラーメッセージとともに失敗する。
 */
async function loadDefaultModel(): Promise<ScoringModel> {
  try {
    const { readFile } = await import('node:fs/promises')
    const url = new URL('../model/model.json', import.meta.url)
    const raw = await readFile(url, 'utf-8')
    return createModel(JSON.parse(raw) as ModelInput)
  } catch (err) {
    throw new Error(
      'Failed to auto-resolve the bundled model (model/model.json). In environments where ' +
        "node:fs/promises isn't available (e.g. a browser), pass the model JSON directly to " +
        `loadParser({ model }), fetched via fetch() or similar. (cause: ${(err as Error).message})`,
    )
  }
}

export async function loadParser(options: ParserOptions = {}): Promise<Parser> {
  const model: ScoringModel = options.model
    ? createModel(options.model)
    : options.modelPath
      ? await loadModelFile(options.modelPath)
      : await loadDefaultModel()
  const defaultConfidence = options.confidence ?? false

  const parseSync: Parser['parseSync'] = (tokens, confidence) => {
    const bunsetsu = chunk([...tokens])
    return parseWithModel(bunsetsu, model, confidence ?? defaultConfidence)
  }

  return {
    parse(text, confidence) {
      return tokenize(text, options.dicPath ? { dicPath: options.dicPath } : undefined).then(
        (tokens) => parseSync(tokens, confidence),
      )
    },
    parseSync,
  }
}