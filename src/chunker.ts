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

/**
 * 境界規則の切り替え。既定はすべて有効。規則ごとの効果を測る実験（train/ablation-chunker.ts）
 * のために個別に切れるようにしてある。
 */
export interface ChunkRules {
  /** サ変接続の名詞の直後の「する」を、その名詞の文節に含める。 */
  sahenSuru: boolean
  /** サ変接続以外の名詞の直後の「する」と、名詞の直後の「できる」「出来る」も同じ文節に含める。 */
  nounSuru: boolean
  /** IPAdic が名詞・サ変接続とする半角の , ! ? を句読点として扱う。 */
  asciiPunctuation: boolean
  /** 開き括弧で文節を始め、その直後の語は括弧と同じ文節に入れる。 */
  openBracket: boolean
  /** 「・」や空白でつながった名詞を1文節にする。 */
  nounLinker: boolean
  /** 非自立の名詞（こと・もの・ため等の形式名詞）で文節を始める。 */
  formalNoun: boolean
  /** 「ことができる」「によると」「かもしれない」等の機能表現を、前の語の文節に含める。 */
  functionalVerb: boolean
  /** 用言の直後の「ために」「ための」「際に」を、その用言の文節に含める。 */
  verbalFormalNoun: boolean
}

export const ALL_RULES: ChunkRules = {
  sahenSuru: true,
  nounSuru: true,
  asciiPunctuation: true,
  openBracket: true,
  nounLinker: true,
  formalNoun: true,
  functionalVerb: true,
  verbalFormalNoun: true,
}

export const NO_RULES: ChunkRules = {
  sahenSuru: false,
  nounSuru: false,
  asciiPunctuation: false,
  openBracket: false,
  nounLinker: false,
  formalNoun: false,
  functionalVerb: false,
  verbalFormalNoun: false,
}

const ASCII_PUNCTUATION = new Set([',', '!', '?'])
const LIGHT_VERBS = new Set(['する', 'できる', '出来る'])
/** 非自立の名詞のうち、GSD で前の語と同じ文節に入るほうが多いもの。 */
const DEPENDENT_FORMAL_NOUNS = new Set(['の', 'ん', 'よう', '以上', '以外', 'みたい'])
/** 直後の形式名詞が必ず文節を始める、連体修飾の語。 */
function isAdnominal(token: KuromojiToken): boolean {
  return token.pos === '連体詞' || (token.pos === '助詞' && token.pos_detail_1 === '連体化')
}

function isIndependent(token: KuromojiToken): boolean {
  if (!INDEPENDENT_POS.has(token.pos)) return false
  // 付属語の一種として現れる「非自立」「接尾」は自立語扱いしない
  if (token.pos_detail_1 === '非自立' || token.pos_detail_1 === '接尾')
    return false
  return true
}

function isNoun(token: KuromojiToken): boolean {
  return token.pos === '名詞'
}

function isAsciiPunctuation(token: KuromojiToken): boolean {
  return ASCII_PUNCTUATION.has(token.surface_form)
}

function isFormalNoun(token: KuromojiToken): boolean {
  return token.pos === '名詞' && token.pos_detail_1 === '非自立'
}

function isNounLinker(token: KuromojiToken): boolean {
  return token.pos === '記号' && (token.surface_form === '・' || token.pos_detail_1 === '空白')
}

function isPredicate(token: KuromojiToken): boolean {
  return token.pos === '動詞' || token.pos === '助動詞'
}

/** 「こと」に続く助詞と、その助詞の後で機能表現を作る動詞。 */
const KOTO_VERBS: Record<string, readonly string[]> = {
  が: ['できる', '出来る', 'ある'],
  に: ['なる'],
  と: ['なる'],
  も: ['ある'],
}

/** tokens[k] が「（用言）ことができる／ことになる／こともある」等の「こと」か。 */
function isKotoExpression(tokens: readonly KuromojiToken[], k: number): boolean {
  const koto = tokens[k]
  const before = tokens[k - 1]
  const particle = tokens[k + 1]
  const verb = tokens[k + 2]
  if (koto === undefined || before === undefined || particle === undefined || verb === undefined)
    return false
  if (!isFormalNoun(koto) || koto.surface_form !== 'こと' || !isPredicate(before)) return false
  if (particle.pos !== '助詞' || verb.pos !== '動詞') return false
  return KOTO_VERBS[particle.surface_form]?.includes(verb.basic_form) ?? false
}

/** 助詞の直後で、その助詞と一体の機能表現を作る用言か（によると・かもしれない・ではない等）。 */
function isFunctionalVerb(tokens: readonly KuromojiToken[], i: number): boolean {
  const token = tokens[i]!
  const prev = tokens[i - 1]
  const before = tokens[i - 2]
  if (prev === undefined || prev.pos !== '助詞') return false
  const base = token.basic_form
  const particle = prev.surface_form
  if (particle === 'に' && base === 'よる') return true
  if (particle === 'かも' && (base === 'しれる' || base === '知れる')) return true
  if (particle === 'つつ' && base === 'ある') return true
  if (particle === 'も' && before?.surface_form === 'に' && (base === 'かかわる' || base === '関わる'))
    return true
  if ((particle === 'は' || particle === 'も') && before?.surface_form === 'で')
    return base === 'ある' || base === 'ない'
  return isKotoExpression(tokens, i - 2)
}

/** 用言の直後の「ために」「ための」「際に」か。 */
function isVerbalFormalNoun(tokens: readonly KuromojiToken[], i: number): boolean {
  const token = tokens[i]!
  const prev = tokens[i - 1]
  const next = tokens[i + 1]
  if (prev === undefined || next === undefined || !isPredicate(prev) || next.pos !== '助詞')
    return false
  if (token.surface_form === 'ため') return next.surface_form === 'に' || next.surface_form === 'の'
  return token.surface_form === '際' && next.surface_form === 'に'
}

export function startsBunsetsu(
  tokens: readonly KuromojiToken[],
  i: number,
  rules: ChunkRules,
): boolean {
  const token = tokens[i]!
  const prev = tokens[i - 1]
  if (prev === undefined) return true

  // 接頭詞は単独で文節を作らず、必ず直後の語に前方から付着する
  if (prev.pos === '接頭詞') return false

  const punctuation = rules.asciiPunctuation && isAsciiPunctuation(token)
  if (punctuation) return false
  const prevIsPunctuation = rules.asciiPunctuation && isAsciiPunctuation(prev)
  // 名詞扱いの句読点の直後では、kuromoji が次の名詞を接尾と解析することがある
  if (prevIsPunctuation && isNoun(token)) return true

  if (rules.openBracket) {
    if (prev.pos_detail_1 === '括弧開') return false
    if (token.pos_detail_1 === '括弧開') return true
  }

  const prevIsNoun = isNoun(prev) && !prevIsPunctuation

  if (rules.functionalVerb && isKotoExpression(tokens, i)) return false
  if (rules.verbalFormalNoun && isFormalNoun(token) && isVerbalFormalNoun(tokens, i)) return false

  if (rules.formalNoun && isFormalNoun(token) && !prevIsNoun) {
    return isAdnominal(prev) || !DEPENDENT_FORMAL_NOUNS.has(token.surface_form)
  }

  if (!isIndependent(token)) return false

  if (rules.functionalVerb && isFunctionalVerb(tokens, i)) return false

  if (token.pos === '動詞' && prevIsNoun) {
    const sahenSuru = prev.pos_detail_1 === 'サ変接続' && token.basic_form === 'する'
    if (sahenSuru ? rules.sahenSuru : rules.nounSuru && LIGHT_VERBS.has(token.basic_form))
      return false
  }

  if (isNoun(token)) {
    if (prevIsNoun) return rules.formalNoun && isFormalNoun(prev)
    const beforeLinker = tokens[i - 2]
    if (rules.nounLinker && isNounLinker(prev) && beforeLinker !== undefined && isNoun(beforeLinker))
      return false
  }

  return true
}

function toBunsetsu(groups: KuromojiToken[][]): Bunsetsu[] {
  return groups.map((tokens, index) => ({
    index,
    tokens,
    surface: tokens.map((t) => t.surface_form).join(''),
    head: null,
  }))
}

/** chunk() と同じだが、境界規則を個別に切り替えられる（実験用）。 */
export function chunkWithRules(tokens: readonly KuromojiToken[], rules: ChunkRules): Bunsetsu[] {
  const groups: KuromojiToken[][] = []
  for (let i = 0; i < tokens.length; i++) {
    const group = groups[groups.length - 1]
    if (group === undefined || startsBunsetsu(tokens, i, rules)) groups.push([tokens[i]!])
    else group.push(tokens[i]!)
  }
  return toBunsetsu(groups)
}

/** IPAdic品詞ベースのルールで形態素列を文節列に分割する。 */
export function chunk(tokens: readonly KuromojiToken[]): Bunsetsu[] {
  return chunkWithRules(tokens, ALL_RULES)
}
