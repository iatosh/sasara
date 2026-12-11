import { tokenize } from 'kuromojin'
import type { Bunsetsu, KuromojiToken } from '../src/types.js'
import type { DependencyType, GoldBunsetsu, GoldSentence } from './gold.js'

export interface AlignedBunsetsu {
  tokens: KuromojiToken[]
  head: number | null
  /** head への弧の種類（D、または並列の P）。パーサーは予測しない。 */
  type: DependencyType
}

export interface AlignedSentence {
  text: string
  tokens: KuromojiToken[]
  bunsetsu: AlignedBunsetsu[]
  /** 形態素の途中に落ちた境界を消すための統合で減った文節の数。 */
  merged: number
}

export interface AlignResult {
  sentences: AlignedSentence[]
  total: number
  /** 統合しても形態素境界に載らず、捨てた文の数。 */
  discarded: number
  /** 残した文の、統合前の文節の数。 */
  bunsetsu: number
  /** 統合で減った文節の数。 */
  merged: number
  /** 統合が1回以上起きた文の数。 */
  mergedSentences: number
}

function tokenBounds(tokens: readonly KuromojiToken[]): Array<{ start: number; end: number }> {
  return tokens.map((t) => {
    const start = t.word_position - 1
    return { start, end: start + t.surface_form.length }
  })
}

/**
 * 正解文節の境界が形態素の途中に落ちる箇所で、その境界が隔てる文節を統合する（次に形態素
 * 境界と合う境界まで）。統合した文節は後ろ側の文節の係り先と種類を引き継ぎ、他の文節の係り先は
 * 統合後の番号に付け替える。後ろ側の係り先が統合した文節の内側を指す場合は、外へ出る係り先を
 * 持つ最後の部分のものを使う。
 *
 * boundaries は形態素境界の文字オフセットの集合（0 と各形態素の終端）。文頭・文末が境界に
 * 載らない場合は統合では直せないので null を返す。
 */
export function mergeAtTokenBoundaries(
  bunsetsu: readonly GoldBunsetsu[],
  boundaries: ReadonlySet<number>,
): GoldBunsetsu[] | null {
  const groups: number[][] = []
  bunsetsu.forEach((b, index) => {
    const previous = groups[groups.length - 1]
    const previousEnd = previous === undefined ? undefined : bunsetsu[previous[previous.length - 1]!]?.end
    if (
      previous !== undefined &&
      previousEnd !== undefined &&
      (!boundaries.has(previousEnd) || !boundaries.has(b.start))
    ) {
      previous.push(index)
    } else {
      groups.push([index])
    }
  })

  const groupOf: number[] = []
  groups.forEach((group, groupIndex) => {
    for (const index of group) groupOf[index] = groupIndex
  })

  const merged: GoldBunsetsu[] = []
  for (const [groupIndex, group] of groups.entries()) {
    const first = bunsetsu[group[0]!]!
    const last = bunsetsu[group[group.length - 1]!]!
    if (!boundaries.has(first.start) || !boundaries.has(last.end)) return null

    let exit: GoldBunsetsu | undefined
    for (let k = group.length - 1; k >= 0; k--) {
      const part = bunsetsu[group[k]!]!
      if (part.head === null || groupOf[part.head] !== groupIndex) {
        exit = part
        break
      }
    }
    if (exit === undefined) return null

    merged.push({
      start: first.start,
      end: last.end,
      head: exit.head === null ? null : (groupOf[exit.head] ?? null),
      type: exit.type,
    })
  }
  return merged
}

/**
 * 生文をkuromojin(IPAdic)で再解析し、正解文節境界を形態素境界に射影する。
 * 境界が形態素の途中に落ちる文節は統合する（mergeAtTokenBoundaries）。統合でも直せない文だけ
 * nullを返す。
 */
export async function alignSentence(gold: GoldSentence): Promise<AlignedSentence | null> {
  const tokens = [...(await tokenize(gold.text))]
  const bounds = tokenBounds(tokens)

  const boundaries = new Set<number>([0])
  for (const b of bounds) boundaries.add(b.end)

  const merged = mergeAtTokenBoundaries(gold.bunsetsu, boundaries)
  if (merged === null) return null

  const bunsetsu: AlignedBunsetsu[] = merged.map((g) => ({
    tokens: tokens.filter((_, i) => {
      const b = bounds[i]
      return b !== undefined && b.start >= g.start && b.end <= g.end
    }),
    head: g.head,
    type: g.type,
  }))

  return { text: gold.text, tokens, bunsetsu, merged: gold.bunsetsu.length - merged.length }
}

/** 文集合を整列し、統合・破棄の件数を含む集計結果を返す。 */
export async function alignAll(golds: readonly GoldSentence[]): Promise<AlignResult> {
  const result: AlignResult = {
    sentences: [],
    total: golds.length,
    discarded: 0,
    bunsetsu: 0,
    merged: 0,
    mergedSentences: 0,
  }

  for (const gold of golds) {
    const aligned = await alignSentence(gold)
    if (aligned === null) {
      result.discarded++
      continue
    }
    result.sentences.push(aligned)
    result.bunsetsu += gold.bunsetsu.length
    result.merged += aligned.merged
    if (aligned.merged > 0) result.mergedSentences++
  }

  return result
}

/** 整列結果を、素性抽出・シフトリデュースが要求する src/types.ts の Bunsetsu[] 形式に変換する。 */
export function alignedToBunsetsu(
  aligned: AlignedSentence,
  headSource: 'gold' | 'none',
): Bunsetsu[] {
  return aligned.bunsetsu.map((b, index) => ({
    index,
    tokens: [...b.tokens],
    surface: b.tokens.map((t) => t.surface_form).join(''),
    head: headSource === 'gold' ? b.head : null,
  }))
}
