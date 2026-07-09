import { tokenize } from 'kuromojin'
import { chunk } from './chunker.js'
import { parseRuleBased } from './parser.js'
import type { Bunsetsu, KuromojiToken } from './types.js'

export { chunk } from './chunker.js'
export { parseRuleBased, runShiftReduce, validateParse } from './parser.js'
export { parseWithModel } from './inference.js'
export { LinearModel } from './model.js'
export type { Bunsetsu, KuromojiToken }
export type { ParserOptions, Parser } from './inference.js'
export { loadParser } from './inference.js'

/** 文をkuromojinで形態素解析し、文節に分割したうえでルールベース係り受けを付与する。 */
export async function parse(text: string): Promise<Bunsetsu[]> {
  const tokens = await tokenize(text)
  return parseSync([...tokens])
}

/** 既にkuromojinで解析済みのトークン列から文節・係り受けを構築する（textlint等での再利用向け）。 */
export function parseSync(tokens: readonly KuromojiToken[]): Bunsetsu[] {
  return parseRuleBased(chunk(tokens))
}