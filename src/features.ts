import type { Bunsetsu, KuromojiToken } from './types.js'

const FUNCTION_POS = new Set(['助詞', '助動詞'])

/** 文節の主辞（最初の自立語、無ければ先頭の形態素）。 */
function headToken(bunsetsu: Bunsetsu): KuromojiToken {
  const independent = bunsetsu.tokens.find(
    (t) => !FUNCTION_POS.has(t.pos) && t.pos !== '記号',
  )
  return independent ?? bunsetsu.tokens[0] ?? bunsetsu.tokens[bunsetsu.tokens.length - 1]!
}

/** 文節末尾の実質的な語尾（末尾の記号を無視した最後の形態素、助詞・助動詞など機能語が主）。 */
function tailToken(bunsetsu: Bunsetsu): KuromojiToken {
  const tokens = bunsetsu.tokens
  for (let i = tokens.length - 1; i >= 0; i--) {
    const t = tokens[i]
    if (t !== undefined && t.pos !== '記号') return t
  }
  return tokens[tokens.length - 1]!
}

function distanceBucket(distance: number): '1' | '2-5' | '6+' {
  if (distance === 1) return '1'
  if (distance <= 5) return '2-5'
  return '6+'
}

function hasCommaBetween(
  bunsetsu: readonly Bunsetsu[],
  depIndex: number,
  headIndex: number,
): boolean {
  for (let i = depIndex; i < headIndex; i++) {
    const b = bunsetsu[i]
    if (b?.tokens.some((t) => t.pos === '記号' && t.pos_detail_1 === '読点')) return true
  }
  return false
}

/**
 * 文節ペア(係り元→候補係り先)の素性を、平均化パーセプトロン用の指標素性キー配列として抽出する。
 * 学習(train.ts)と推論(model.ts経由)の双方から共用する。
 */
export function extractFeatures(
  bunsetsu: readonly Bunsetsu[],
  depIndex: number,
  headIndex: number,
): string[] {
  const dep = bunsetsu[depIndex]
  const head = bunsetsu[headIndex]
  if (dep === undefined || head === undefined) {
    throw new Error(`bunsetsu index out of range: dep=${depIndex} head=${headIndex}`)
  }

  const depHead = headToken(dep)
  const depTail = tailToken(dep)
  const headHead = headToken(head)
  const headTail = tailToken(head)

  return [
    `dep_pos=${depHead.pos}`,
    `dep_surface=${depHead.surface_form}`,
    `dep_tail_surface=${depTail.surface_form}`,
    `dep_tail_conj=${depTail.conjugated_form}`,
    `head_pos=${headHead.pos}`,
    `head_surface=${headHead.surface_form}`,
    `head_tail_surface=${headTail.surface_form}`,
    `head_tail_conj=${headTail.conjugated_form}`,
    `distance=${distanceBucket(headIndex - depIndex)}`,
    `comma_between=${hasCommaBetween(bunsetsu, depIndex, headIndex)}`,
    `head_is_final=${headIndex === bunsetsu.length - 1}`,
  ]
}
