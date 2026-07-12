/** 正解文節構造: 文字オフセットによる境界と、文節単位の係り先。 */
export interface GoldBunsetsu {
  start: number
  end: number
  head: number | null
}

export interface GoldSentence {
  text: string
  bunsetsu: GoldBunsetsu[]
}

interface ConlluToken {
  id: number
  form: string
  head: number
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
    const misc = fields[9]
    if (form === undefined || headField === undefined || misc === undefined) {
      throw new Error(`malformed CoNLL-U token line: ${line}`)
    }

    const bunsetuBI = parseMisc(misc).get('BunsetuBILabel')
    if (bunsetuBI !== 'B' && bunsetuBI !== 'I') {
      throw new Error(
        `token ${idField} ("${form}") in sentence "${sentText}" is missing BunsetuBILabel in MISC; ` +
          'UD-tree-based derivation fallback is not implemented (unnecessary: UD_Japanese-GSD annotates it on every token)',
      )
    }

    tokens.push({ id: Number(idField), form, head: Number(headField), bunsetuBI })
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

/** BunsetuBILabelの B/I でトークンを文節にグルーピングし、UD係り受け弧から文節間の係り先を導出する。 */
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

  return groups.map((group, index) => {
    const ids = new Set(group.map((t) => t.id))
    const exits = group.filter((t) => !ids.has(t.head))
    if (exits.length !== 1) {
      throw new Error(
        `bunsetsu ${index} has ${exits.length} tokens whose UD head lies outside the bunsetsu ` +
          '(expected exactly 1: the phrase must form a single subtree)',
      )
    }
    const exitToken = exits[0]
    const start = Math.min(...group.map((t) => t.start))
    const end = Math.max(...group.map((t) => t.end))
    const head =
      exitToken?.head === 0 ? null : (bunsetsuOf.get(exitToken?.head ?? -1) ?? null)
    return { start, end, head }
  })
}

/** CoNLL-U ソース全体を、BunsetuBILabel と UD 係り受け弧から導出した正解文節構造の配列にパースする。 */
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
