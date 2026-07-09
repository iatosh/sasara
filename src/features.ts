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

/** 語尾が助詞（格助詞・係助詞等）ならその表層、そうでなければ'NONE'。格・係助詞の種別を明示素性として使うため。 */
function particleSurface(bunsetsu: Bunsetsu): string {
  const tail = tailToken(bunsetsu)
  return tail.pos === '助詞' ? tail.surface_form : 'NONE'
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

/** 文節末尾の記号種別（読点・句点・括弧閉等）、記号でなければ'NONE'。 */
function trailingPunctType(bunsetsu: Bunsetsu): string {
  const last = bunsetsu.tokens[bunsetsu.tokens.length - 1]
  return last?.pos === '記号' ? last.pos_detail_1 || 'symbol' : 'NONE'
}

/** 文節先頭の記号種別（括弧開等）、記号でなければ'NONE'。 */
function leadingPunctType(bunsetsu: Bunsetsu): string {
  const first = bunsetsu.tokens[0]
  return first?.pos === '記号' ? first.pos_detail_1 || 'symbol' : 'NONE'
}

/**
 * 文節ペア(係り元→候補係り先)の素性を、平均化パーセプトロン用の指標素性キー配列として抽出する。
 * 学習(train.ts)と推論(model.ts経由)の双方から共用する。単素性に加え、Sassano(2004)流に
 * 効果の大きい2〜3項の組み合わせ(conjunction)素性を系統的に加える。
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
  const depParticle = particleSurface(dep)
  const headParticle = particleSurface(head)
  const distance = distanceBucket(headIndex - depIndex)

  return [
    // 単素性
    `dep_pos=${depHead.pos}`,
    `dep_surface=${depHead.surface_form}`,
    `dep_tail_surface=${depTail.surface_form}`,
    `dep_tail_conj=${depTail.conjugated_form}`,
    `dep_particle=${depParticle}`,
    `head_pos=${headHead.pos}`,
    `head_surface=${headHead.surface_form}`,
    `head_tail_surface=${headTail.surface_form}`,
    `head_tail_conj=${headTail.conjugated_form}`,
    `head_particle=${headParticle}`,
    `distance=${distance}`,
    `comma_between=${hasCommaBetween(bunsetsu, depIndex, headIndex)}`,
    `head_is_final=${headIndex === bunsetsu.length - 1}`,
    `dep_trailing_punct=${trailingPunctType(dep)}`,
    `head_leading_punct=${leadingPunctType(head)}`,

    // 組み合わせ素性(conjunction)
    `dep_particle_x_head_pos=${depParticle}|${headHead.pos}`,
    `dep_pos_x_head_pos_x_distance=${depHead.pos}|${headHead.pos}|${distance}`,
    `dep_particle_x_head_tail=${depParticle}|${headTail.surface_form}`,
    `dep_tail_conj_x_head_pos=${depTail.conjugated_form}|${headHead.pos}`,
  ]
}
