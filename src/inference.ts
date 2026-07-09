import { tokenize } from 'kuromojin'
import { chunk } from './chunker.js'
import { extractFeatures, PartialTree } from './features.js'
import { parseRuleBased, runShiftReduce } from './parser.js'
import { type ScoringModel, LinearModel } from './model.js'
import type { Bunsetsu, KuromojiToken } from './types.js'

/** モデルのスコアで判定しながらシフトリデュースを実行し、係り先を推論する。 */
function decodeShiftReduce(
  bunsetsu: readonly Bunsetsu[],
  model: ScoringModel,
): Array<number | null> {
  const partialTree = new PartialTree()
  return runShiftReduce(
    bunsetsu.length,
    (dep, head) => model.score(extractFeatures(bunsetsu, dep, head, partialTree)) > 0,
    (dep, head) => partialTree.record(bunsetsu, dep, head),
  )
}

/**
 * 文節列に学習済みモデルを適用し、係り受けを付与した文節列を返す。
 * bunsetsu の head は全て上書きされる。
 */
export function parseWithModel(
  bunsetsu: readonly Bunsetsu[],
  model: ScoringModel,
): Bunsetsu[] {
  const heads = decodeShiftReduce(bunsetsu, model)
  return bunsetsu.map((b, index) => ({ ...b, head: heads[index] ?? null }))
}

/** モデル付きパーサーのオプション。 */
export interface ParserOptions {
  /** モデルファイルのパス（指定しない場合はルールベース） */
  modelPath?: string
}

/** モデル付きパーサー。loadParser() で作成。 */
export interface Parser {
  parse(text: string): Promise<Bunsetsu[]>
  parseSync(tokens: readonly KuromojiToken[]): Bunsetsu[]
}

/** モデルをロードしてパーサーを作成する（ルールベースのフォールバックも可能）。 */
export async function loadParser(options: ParserOptions = {}): Promise<Parser> {
  const model = options.modelPath
    ? await LinearModel.load(options.modelPath)
    : undefined

  const parseSync: Parser['parseSync'] = (tokens) => {
    const bunsetsu = chunk([...tokens])
    if (model) {
      return parseWithModel(bunsetsu, model)
    }
    return parseRuleBased(bunsetsu)
  }

  return {
    async parse(text: string): Promise<Bunsetsu[]> {
      const tokens = await tokenize(text)
      return parseSync(tokens)
    },
    parseSync,
  }
}