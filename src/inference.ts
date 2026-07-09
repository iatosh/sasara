import { tokenize } from 'kuromojin'
import { chunk } from './chunker.js'
import { extractFeatures, PartialTree } from './features.js'
import { parseRuleBased, runShiftReduce } from './parser.js'
import { LinearModel } from './model.js'
import type { Bunsetsu, KuromojiToken } from './types.js'

/** 各文節の信頼度（モデル使用時のみ）。root は null。 */
export interface Confidence {
  /** attach 判定のスコア。正で attach、負で shift。 */
  score: number
  /** 次候補（head+1 または shift=0）との差。正で小さいほど拮抗。 */
  margin: number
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
      if (attach) confidences[dep] = { score: s, margin: s - nextS }
      return attach
    },
    (dep, head) => partialTree.record(bunsetsu, dep, head),
  )

  return { heads, confidences }
}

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