import type { Bunsetsu, KuromojiToken } from './types.js'

const INDEPENDENT_POS = new Set([
  '動詞',
  '形容詞',
  '名詞',
  '副詞',
  '連体詞',
  '接続詞',
  '感動詞',
  '接頭詞',
])

function isIndependent(token: KuromojiToken): boolean {
  if (!INDEPENDENT_POS.has(token.pos)) return false
  if (token.pos_detail_1 === '非自立' || token.pos_detail_1 === '接尾')
    return false
  return true
}

function isNoun(token: KuromojiToken): boolean {
  return token.pos === '名詞'
}

/** IPAdic品詞ベースのルールで形態素列を文節列に分割する。 */
export function chunk(tokens: readonly KuromojiToken[]): Bunsetsu[] {
  const groups: KuromojiToken[][] = []

  for (const token of tokens) {
    const prevGroup = groups[groups.length - 1]
    const prevToken = prevGroup?.[prevGroup.length - 1]

    const prevIsPrefix = prevToken?.pos === '接頭詞'

    const startsNewBunsetsu =
      prevGroup === undefined ||
      (!prevIsPrefix &&
        isIndependent(token) &&
        !(prevToken !== undefined && isNoun(prevToken) && isNoun(token)))

    if (startsNewBunsetsu) {
      groups.push([token])
    } else {
      prevGroup.push(token)
    }
  }

  return groups.map((tokens, index) => ({
    index,
    tokens,
    surface: tokens.map((t) => t.surface_form).join(''),
    head: null,
  }))
}
