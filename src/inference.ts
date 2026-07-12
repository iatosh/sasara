import { tokenize } from 'kuromojin'
import { chunk } from './chunker.js'
import { extractFeatures, PartialTree } from './features.js'
import { parseRuleBased, runShiftReduce } from './parser.js'
import { LinearModel } from './model.js'
import type { Bunsetsu, KuromojiToken } from './types.js'

/** 各文節の信頼度（モデル使用時のみ）。root は null。 */
export interface Confidence {
  /** attach 判定のスコア。正で attach、負で shift。forced=true の場合、この値は
   *  実際の attach/shift 判定には使われていない（末尾強制マージのため参考値）。 */
  score: number
  /** 次候補（head+1 または shift=0）との差。正で大きいほど拮抗が少ない（自信が強い）。
   *  forced=true の場合は参考値で、次候補との比較を行わないため常に margin === score
   *  （文末=shift不可のため shift=0 規約と同値）。 */
  margin: number
  /** true なら、文末で残ったスタック要素が分類器の判定を経ずに強制的に直前の文節へ
   *  併合された（shift-reduce の末尾処理）。score/margin はこの強制判定には無関係の
   *  参考値であり、通常の attach 判定（forced=false）と同列に信頼度として扱うべきではない。 */
  forced: boolean
}

function decodeWithConfidence(
  bunsetsu: readonly Bunsetsu[],
  model: LinearModel,
): { heads: Array<number | null>; confidences: Array<Confidence | null> } {
  const partialTree = new PartialTree()
  const confidences: Array<Confidence | null> = new Array(bunsetsu.length).fill(null)

  const heads = runShiftReduce(
    bunsetsu.length,
    (dep, head) => {
      const s = model.score(extractFeatures(bunsetsu, dep, head, partialTree))
      const nextHead = head + 1 < bunsetsu.length ? head + 1 : null
      const nextS = nextHead !== null
        ? model.score(extractFeatures(bunsetsu, dep, nextHead, partialTree))
        : 0
      const attach = s > 0
      if (attach) confidences[dep] = { score: s, margin: s - nextS, forced: false }
      return attach
    },
    (dep, head) => {
      // 通常の attach 判定 (decide()=true) を経ずにここへ来た = 文末強制マージ。
      // decide() は呼ばれていないので confidences[dep] はまだ null のまま。
      // record 前の部分木状態でスコアリングし、decide() と同じ条件で算出する。
      if (confidences[dep] === null) {
        const s = model.score(extractFeatures(bunsetsu, dep, head, partialTree))
        confidences[dep] = { score: s, margin: s, forced: true }
      }
      partialTree.record(bunsetsu, dep, head)
    },
  )

  return { heads, confidences }
}

/** 学習済み線形モデルで係り受けを解析する。bunsetsu は1文分を想定（複数文は非対応）。 */
export function parseWithModel(
  bunsetsu: readonly Bunsetsu[],
  model: LinearModel,
  confidence = false,
): Bunsetsu[] {
  const { heads, confidences } = decodeWithConfidence(bunsetsu, model)
  if (confidence) {
    return bunsetsu.map((b, i) => ({
      ...b,
      head: heads[i] ?? null,
      confidence: confidences[i] ?? null,
    }))
  }
  return bunsetsu.map((b, i) => ({ ...b, head: heads[i] ?? null }))
}

export interface ParserOptions {
  modelPath?: string
  confidence?: boolean
}

export interface Parser {
  /** text は1文を想定（複数文のドキュメント入力・文分割は対象外。呼び出し側で文分割すること）。 */
  parse(text: string, confidence?: boolean): Promise<Bunsetsu[]>
  parseSync(tokens: readonly KuromojiToken[], confidence?: boolean): Bunsetsu[]
}

export async function loadParser(options: ParserOptions = {}): Promise<Parser> {
  const model = options.modelPath ? await LinearModel.load(options.modelPath) : undefined
  const defaultConfidence = options.confidence ?? false

  const parseSync: Parser['parseSync'] = (tokens, confidence) => {
    const bunsetsu = chunk([...tokens])
    if (model) {
      return parseWithModel(bunsetsu, model, confidence ?? defaultConfidence)
    }
    return parseRuleBased(bunsetsu)
  }

  return {
    parse(text, confidence) {
      return tokenize(text).then((tokens) => parseSync(tokens, confidence))
    },
    parseSync,
  }
}