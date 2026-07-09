import { tokenize } from 'kuromojin'
import type { KuromojiToken } from '../src/types.js'
import type { GoldSentence } from './gold.js'

export interface AlignedBunsetsu {
  tokens: KuromojiToken[]
  head: number | null
}

export interface AlignedSentence {
  tokens: KuromojiToken[]
  bunsetsu: AlignedBunsetsu[]
}

export interface AlignResult {
  sentences: AlignedSentence[]
  total: number
  discarded: number
}

function tokenBounds(tokens: readonly KuromojiToken[]): Array<{ start: number; end: number }> {
  return tokens.map((t) => {
    const start = t.word_position - 1
    return { start, end: start + t.surface_form.length }
  })
}

/**
 * 生文をkuromojin(IPAdic)で再解析し、正解文節境界を形態素境界に射影する。
 * 文節境界がどの形態素境界とも一致しない文は破棄しnullを返す。
 */
export async function alignSentence(gold: GoldSentence): Promise<AlignedSentence | null> {
  const tokens = [...(await tokenize(gold.text))]
  const bounds = tokenBounds(tokens)

  const boundaries = new Set<number>([0])
  for (const b of bounds) boundaries.add(b.end)

  for (const bunsetsu of gold.bunsetsu) {
    if (!boundaries.has(bunsetsu.start) || !boundaries.has(bunsetsu.end)) return null
  }

  const bunsetsu: AlignedBunsetsu[] = gold.bunsetsu.map((g) => ({
    tokens: tokens.filter((_, i) => {
      const b = bounds[i]
      return b !== undefined && b.start >= g.start && b.end <= g.end
    }),
    head: g.head,
  }))

  return { tokens, bunsetsu }
}

/** 文集合を整列し、破棄率を含む集計結果を返す。 */
export async function alignAll(golds: readonly GoldSentence[]): Promise<AlignResult> {
  const sentences: AlignedSentence[] = []
  let discarded = 0

  for (const gold of golds) {
    const aligned = await alignSentence(gold)
    if (aligned === null) discarded++
    else sentences.push(aligned)
  }

  return { sentences, total: golds.length, discarded }
}
