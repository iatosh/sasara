import { chunk } from './chunker.js'
import { loadParser } from './inference.js'
import type { Bunsetsu } from './types.js'

export { loadParser, parseWithModel } from './inference.js'
export type { Parser, ParserOptions, Confidence } from './inference.js'
export type {
  LinearModelData,
  HashedModelData,
  HashedModelJSON,
  ModelInput,
  Calibration,
} from './model.js'
export { chunk }
export type { Bunsetsu, KuromojiToken } from './types.js'

let defaultParser: ReturnType<typeof loadParser> | undefined

/**
 * 同梱の学習済みモデルで解析する便利関数。モデルは初回呼び出し時に自動解決してキャッシュする
 * （dicPath を指定した呼び出しはキャッシュを使わず毎回モデルを読み込み直す - ブラウザ等で
 * dicPath を必要とする環境では代わりに loadParser() を直接使うことを推奨）。
 * 入力は1文を想定（複数文のドキュメント入力・文分割は対象外。呼び出し側で文分割すること）。
 * ルールベース解析へのフォールバックはしない - モデルが解決できない環境では例外を投げる。
 */
export async function parse(text: string, dicPath?: string): Promise<Bunsetsu[]> {
  if (dicPath !== undefined) {
    const parser = await loadParser({ dicPath })
    return parser.parse(text)
  }
  defaultParser ??= loadParser()
  const parser = await defaultParser
  return parser.parse(text)
}
