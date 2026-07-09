import { tokenize } from 'kuromojin'
import { chunk } from './chunker.js'
import { extractFeatures, PartialTree } from './features.js'
import { parseRuleBased, runShiftReduce } from './parser.js'
import { type ScoringModel, LinearModel } from './model.js'
import type { Bunsetsu, KuromojiToken } from './types.js'

/** 各文節の信頼度情報（モデル使用時のみ）。 */
export interface Confidence {
  /** attach 判定のスコア（モデルの生出力）。正で attach、負で shift。 */
  score: number
  /** 次候補（head の次の文節、または shift=0）とのスコア差。正で小さいほど拮抗。 */
  margin: number
}

/**
 * シフトリデュースで係り先と信頼度の両方を推論する。
 * 各 attach 判定で score と margin（次候補との差）を記録。
 * root (最後の文節) は null。
 */
function decodeShiftReduceWithConfidence(
  bunsetsu: readonly Bunsetsu[],
  model: ScoringModel,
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
      const margin = s - nextS
      const attach = s > 0
      if (attach) {
        confidences[dep] = { score: s, margin }
      }
      return attach
    },
    (dep, head) => partialTree.record(bunsetsu, dep, head),
  )

  return { heads, confidences }
}

/**
 * 文節列に学習済みモデルを適用し、係り受けを付与した文節列を返す。
 * `options.confidence` が true の場合、各文節に confidence 情報 (score, margin) を添付。
 */
export function parseWithModel(
  bunsetsu: readonly Bunsetsu[],
  model: ScoringModel,
  options: { confidence?: boolean } = {},
): Bunsetsu[] {
  const { heads, confidences } = decodeShiftReduceWithConfidence(bunsetsu, model)

  if (options.confidence) {
    return bunsetsu.map((b, index) => ({
      ...b,
      head: heads[index] ?? null,
      confidence: confidences[index] ?? null,
    }))
  }
  return bunsetsu.map((b, index) => ({ ...b, head: heads[index] ?? null }))
}

/** モデル付きパーサーのオプション。 */
export interface ParserOptions {
  /** モデルファイルのパス（指定しない場合はルールベース） */
  modelPath?: string
  /** 常に confidence を添付する場合は true（parse 側で上書き可能）。 */
  confidence?: boolean
}

/** parse / parseSync のオプション。 */
export interface ParseOptions {
  /** confidence を添付するかどうか。 */
  confidence?: boolean
}

/** モデル付きパーサー。loadParser() で作成。 */
export interface Parser {
  parse(text: string, options?: ParseOptions): Promise<Bunsetsu[]>
  parseSync(tokens: readonly KuromojiToken[], options?: ParseOptions): Bunsetsu[]
}

/** モデルをロードしてパーサーを作成する。 */
export async function loadParser(options: ParserOptions = {}): Promise<Parser> {
  const model = options.modelPath
    ? await LinearModel.load(options.modelPath)
    : undefined
  const defaultConfidence = options.confidence ?? false

  const parseSync: Parser['parseSync'] = (tokens, parseOptions) => {
    const bunsetsu = chunk([...tokens])
    if (model) {
      return parseWithModel(bunsetsu, model, {
        confidence: parseOptions?.confidence ?? defaultConfidence,
      })
    }
    return parseRuleBased(bunsetsu)
  }

  return {
    async parse(text: string, parseOptions?): Promise<Bunsetsu[]> {
      const tokens = await tokenize(text)
      return parseSync(tokens, parseOptions)
    },
    parseSync,
  }
}