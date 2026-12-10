/**
 * 係り受けの種類（京大コーパス・CaboCha の記法）。D は通常の係り受け、P は並列で、
 * 並列句の中の「次の並列要素へ係る」弧に付く。パーサーは予測しない。
 */
export type DependencyType = 'D' | 'P'

/** 正解文節構造: 文字オフセットによる境界と、文節単位の係り先。 */
export interface GoldBunsetsu {
  start: number
  end: number
  head: number | null
  /** head への弧の種類。根（head が null）は D。 */
  type: DependencyType
}

export interface GoldSentence {
  text: string
  bunsetsu: GoldBunsetsu[]
}

interface ConlluToken {
  id: number
  form: string
  head: number
  deprel: string
  bunsetuBI: 'B' | 'I'
}

function isRealTokenId(idField: string): boolean {
  // multiword tokens ("1-2") and empty nodes ("3.1") are not part of the
  // primary token sequence and carry no BunsetuBILabel of their own.
  return /^\d+$/.test(idField)
}

function parseMisc(misc: string): Map<string, string> {
  const entries = new Map<string, string>()
  if (misc === '_') return entries
  for (const pair of misc.split('|')) {
    const eq = pair.indexOf('=')
    if (eq === -1) continue
    entries.set(pair.slice(0, eq), pair.slice(eq + 1))
  }
  return entries
}

function parseTokens(lines: string[], sentText: string): ConlluToken[] {
  const tokens: ConlluToken[] = []
  for (const line of lines) {
    const fields = line.split('\t')
    const idField = fields[0]
    if (idField === undefined || !isRealTokenId(idField)) continue

    const form = fields[1]
    const headField = fields[6]
    const deprel = fields[7]
    const misc = fields[9]
    if (
      form === undefined ||
      headField === undefined ||
      deprel === undefined ||
      misc === undefined
    ) {
      throw new Error(`malformed CoNLL-U token line: ${line}`)
    }

    const bunsetuBI = parseMisc(misc).get('BunsetuBILabel')
    if (bunsetuBI !== 'B' && bunsetuBI !== 'I') {
      throw new Error(
        `token ${idField} ("${form}") in sentence "${sentText}" is missing BunsetuBILabel in MISC; ` +
          'UD-tree-based derivation fallback is not implemented (unnecessary: UD_Japanese-GSD annotates it on every token)',
      )
    }

    tokens.push({ id: Number(idField), form, head: Number(headField), deprel, bunsetuBI })
  }
  return tokens
}

/** トークン列を文字オフセット付きで元テキストに割り付ける。 */
function locateTokens(
  text: string,
  tokens: ConlluToken[],
): Array<ConlluToken & { start: number; end: number }> {
  let pos = 0
  return tokens.map((token) => {
    while (pos < text.length && !text.startsWith(token.form, pos)) pos++
    if (pos >= text.length && token.form.length > 0) {
      throw new Error(`could not locate token "${token.form}" (id=${token.id}) in text "${text}"`)
    }
    const start = pos
    const end = pos + token.form.length
    pos = end
    return { ...token, start, end }
  })
}

/**
 * UD の並列（後ろの並列要素が先頭の並列要素へ左向きに `conj` で係る）を、京大コーパス・
 * CaboCha と同じ右向きの形に書き換える: 各並列要素は次の並列要素へ P で係り、最後の要素が
 * 先頭要素の元の係り先（と種類）を引き継ぐ。heads をその場で書き換え、弧の種類を返す。
 *
 * 先頭要素の位置順に処理するので、並列要素がさらに並列を持つ入れ子では、外側の連鎖で
 * 付け替えた係り先を内側の最後の要素が引き継ぐ。
 */
function rewriteCoordination(
  heads: Array<number | null>,
  deprels: readonly string[],
): DependencyType[] {
  const types: DependencyType[] = heads.map(() => 'D')

  const laterConjuncts = new Map<number, number[]>()
  heads.forEach((head, index) => {
    if (deprels[index] !== 'conj' || head === null || head >= index) return
    const group = laterConjuncts.get(head)
    if (group === undefined) laterConjuncts.set(head, [index])
    else group.push(index)
  })

  const firsts = [...laterConjuncts.keys()].sort((a, b) => a - b)
  for (const first of firsts) {
    const chain = [first, ...(laterConjuncts.get(first) ?? [])]
    const outsideHead = heads[first] ?? null
    const outsideType = types[first] ?? 'D'
    for (let k = 0; k < chain.length - 1; k++) {
      heads[chain[k]!] = chain[k + 1]!
      types[chain[k]!] = 'P'
    }
    const last = chain[chain.length - 1]!
    heads[last] = outsideHead
    types[last] = outsideType
  }

  return types
}

/**
 * BunsetuBILabelの B/I でトークンを文節にグルーピングし、UD係り受け弧から文節間の係り先を導出する。
 * 並列は rewriteCoordination で右向きの形に直す。
 */
function deriveBunsetsu(
  located: Array<ConlluToken & { start: number; end: number }>,
): GoldBunsetsu[] {
  const groups: Array<Array<ConlluToken & { start: number; end: number }>> = []
  for (const token of located) {
    if (token.bunsetuBI === 'B' || groups.length === 0) {
      groups.push([token])
    } else {
      groups[groups.length - 1]?.push(token)
    }
  }

  const bunsetsuOf = new Map<number, number>()
  groups.forEach((group, index) => {
    for (const token of group) bunsetsuOf.set(token.id, index)
  })

  const spans: Array<{ start: number; end: number }> = []
  const heads: Array<number | null> = []
  const deprels: string[] = []
  groups.forEach((group, index) => {
    const ids = new Set(group.map((t) => t.id))
    const exits = group.filter((t) => !ids.has(t.head))
    if (exits.length !== 1) {
      throw new Error(
        `bunsetsu ${index} has ${exits.length} tokens whose UD head lies outside the bunsetsu ` +
          '(expected exactly 1: the phrase must form a single subtree)',
      )
    }
    const exitToken = exits[0]
    spans.push({
      start: Math.min(...group.map((t) => t.start)),
      end: Math.max(...group.map((t) => t.end)),
    })
    heads.push(exitToken?.head === 0 ? null : (bunsetsuOf.get(exitToken?.head ?? -1) ?? null))
    deprels.push(exitToken?.deprel ?? '')
  })

  const types = rewriteCoordination(heads, deprels)
  return spans.map((span, index) => ({
    ...span,
    head: heads[index] ?? null,
    type: types[index] ?? 'D',
  }))
}

/**
 * CoNLL-U ソース全体を、BunsetuBILabel と UD 係り受け弧から導出した正解文節構造の配列にパースする。
 * 並列は右向きの形に書き換え済み（rewriteCoordination）。
 */
export function parseConlluGold(source: string): GoldSentence[] {
  const sentences: GoldSentence[] = []
  const blocks = source.split(/\r?\n\r?\n/).map((b) => b.trim())

  for (const block of blocks) {
    if (block === '') continue
    const lines = block.split(/\r?\n/)

    const textLine = lines.find((l) => l.startsWith('# text ='))
    if (textLine === undefined) continue
    const text = textLine.slice('# text ='.length).trim()

    const tokenLines = lines.filter((l) => !l.startsWith('#'))
    const tokens = parseTokens(tokenLines, text)
    const located = locateTokens(text, tokens)
    try {
      const bunsetsu = deriveBunsetsu(located)
      sentences.push({ text, bunsetsu })
    } catch (err) {
      // Some UD annotations (e.g. UD_Japanese-PUD) occasionally violate the
      // bunsetsu-as-single-subtree invariant GSD always respects. Skip the
      // sentence rather than aborting the whole file, matching align.ts's
      // best-effort discard-and-continue behavior. Missing BunsetuBILabel
      // (parseTokens) and text/offset mismatches (locateTokens) stay hard
      // failures - those indicate a dataset-wide annotation gap, not a
      // per-sentence structural anomaly.
      console.warn(`skipping malformed sentence "${text}": ${(err as Error).message}`)
    }
  }

  return sentences
}
