import { tokenize } from 'kuromojin'
import { chunk } from './chunker.js'
import { parseRuleBased } from './parser.js'
import type { Bunsetsu, KuromojiToken } from './types.js'

export { loadParser, parseWithModel } from './inference.js'
export type { Parser, ParserOptions, Confidence } from './inference.js'
export type { LinearModelData, Calibration } from './model.js'
export type { Bunsetsu, KuromojiToken }

/**
 * 文を kuromojin で形態素解析し、ルールベース係り受けを付与する（後方互換）。
 * 入力は1文を想定（複数文のドキュメント入力・文分割は対象外。呼び出し側で文分割すること）。
 * dicPath は kuromoji 辞書ファイルの場所（ブラウザ環境等、Node のデフォルト探索が
 * 使えない場合に指定する）。kuromojin の tokenize() にそのまま渡す。
 */
export async function parse(text: string, dicPath?: string): Promise<Bunsetsu[]> {
  const tokens = await tokenize(text, dicPath ? { dicPath } : undefined)
  return parseSync([...tokens])
}

/**
 * kuromojin トークン列から解析する（textlint 等での再利用向け、後方互換）。
 * 入力は1文分のトークン列を想定（複数文のドキュメント入力は対象外）。
 */
export function parseSync(tokens: readonly KuromojiToken[]): Bunsetsu[] {
  return parseRuleBased(chunk(tokens))
}