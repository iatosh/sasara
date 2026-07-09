import { tokenize } from 'kuromojin'
import { chunk } from './chunker.js'
import { parseRuleBased } from './parser.js'
import type { Bunsetsu, KuromojiToken } from './types.js'

export { loadParser, parseWithModel } from './inference.js'
export type { Parser, ParserOptions, Confidence } from './inference.js'
export type { Bunsetsu, KuromojiToken }

/** 文を kuromojin で形態素解析し、ルールベース係り受けを付与する（後方互換）。 */
export async function parse(text: string): Promise<Bunsetsu[]> {
  const tokens = await tokenize(text)
  return parseSync([...tokens])
}

/** kuromojin トークン列から解析する（textlint 等での再利用向け、後方互換）。 */
export function parseSync(tokens: readonly KuromojiToken[]): Bunsetsu[] {
  return parseRuleBased(chunk(tokens))
}