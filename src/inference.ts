import { tokenize } from 'kuromojin'
import { chunk } from './chunker.js'
import { chunkWithModel } from './chunker-model.js'
import { extractFeatureParts, PartialTree, type SurfaceFilter } from './features.js'
import { runShiftReduce } from './parser.js'
import {
  createModel,
  LinearModel,
  loadModelFile,
  type ModelInput,
  type ScoringModel,
} from './model.js'
import type { Bunsetsu, KuromojiToken } from './types.js'

/** 各文節の信頼度。root は null。 */
export interface Confidence {
  /** attach 判定のスコア。正で attach、負で shift。forced=true の場合、この値は
   *  実際の attach/shift 判定には使われていない（末尾強制マージのため参考値）。 */
  score: number
  /** |score| を Platt 較正した P(attach 判定が正しい)。較正係数が無いモデルでは NaN。 */
  probability: number
  /** true なら、文末で残ったスタック要素が分類器の判定を経ずに強制的に直前の文節へ
   *  併合された。score はこの強制判定には無関係の参考値である。 */
  forced: boolean
}

/**
 * モデルが学習時に使った素性設定で係り先を決める。学習中の dev 評価・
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
  /**
   * 文節の分け方。'model' はモデルに同梱された境界分類器（モデルに無ければルール）、
   * 'rules' は常にルールベースの chunk()。既定は 'model'。
   */
  chunker?: 'model' | 'rules'
  /** kuromoji 辞書ファイルの場所（ブラウザ環境等、Node のデフォルト探索が使えない
   *  場合に指定する）。kuromojin の tokenize() にそのまま渡す。 */
  dicPath?: string
}

export interface Parser {
  /** text は1文を想定（複数文のドキュメント入力・文分割は対象外。呼び出し側で文分割すること）。 */
  parse(text: string, confidence?: boolean): Promise<Bunsetsu[]>
  parseSync(tokens: readonly KuromojiToken[], confidence?: boolean): Bunsetsu[]
}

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
  const chunkerWeights = options.chunker === 'rules' ? undefined : model.chunker
  const chunkerModel = chunkerWeights ? new LinearModel(chunkerWeights) : undefined

  const parseSync: Parser['parseSync'] = (tokens, confidence) => {
    const bunsetsu = chunkerModel ? chunkWithModel([...tokens], chunkerModel) : chunk([...tokens])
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