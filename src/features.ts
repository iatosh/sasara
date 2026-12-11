import type { Bunsetsu, KuromojiToken } from './types.js'

const FUNCTION_POS = new Set(['助詞', '助動詞'])
const CORE_PARTICLES = ['は', 'が', 'を', 'に', 'で', 'と', 'へ', 'から', 'まで', 'も'] as const

/** 文節の主辞（最初の自立語、無ければ先頭の形態素）。 */
export function headToken(bunsetsu: Bunsetsu): KuromojiToken {
  const independent = bunsetsu.tokens.find(
    (t) => !FUNCTION_POS.has(t.pos) && t.pos !== '記号',
  )
  return independent ?? bunsetsu.tokens[0] ?? bunsetsu.tokens[bunsetsu.tokens.length - 1]!
}

/** 文節末尾の実質的な語尾（末尾の記号を無視した最後の形態素、助詞・助動詞など機能語が主）。 */
export function tailToken(bunsetsu: Bunsetsu): KuromojiToken {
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

function distanceBucket(distance: number): '1' | '2' | '3-5' | '6+' {
  if (distance === 1) return '1'
  if (distance === 2) return '2'
  if (distance <= 5) return '3-5'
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
 * シフトリデュース処理中、各文節が「すでにどの依存文節を受けたか」を追跡する部分木状態。
 * 同一の格助詞が同じ係り先に二重に係ることを避けるといった動的素性のために、
 * オラクル導出時・推論時のどちらでも同じ手順(record→次の判定)で更新すること。
 */
export class PartialTree {
  private readonly particles = new Map<number, Set<string>>()
  private readonly counts = new Map<number, number>()
  private readonly heads = new Map<number, number>()

  record(bunsetsu: readonly Bunsetsu[], depIndex: number, headIndex: number): void {
    const dep = bunsetsu[depIndex]
    if (dep === undefined) return
    const particle = particleSurface(dep)
    const set = this.particles.get(headIndex) ?? new Set<string>()
    set.add(particle)
    this.particles.set(headIndex, set)
    this.counts.set(headIndex, (this.counts.get(headIndex) ?? 0) + 1)
    this.heads.set(depIndex, headIndex)
  }

  hasParticle(headIndex: number, particle: string): boolean {
    return this.particles.get(headIndex)?.has(particle) ?? false
  }

  countBucket(headIndex: number): '0' | '1' | '2+' {
    return countBucket(this.counts.get(headIndex) ?? 0)
  }

  /** すでに決まっている係り先。未決定なら undefined (シフトリデュースでは候補の係り先は常に未決定)。 */
  headOf(index: number): number | undefined {
    return this.heads.get(index)
  }
}

function countBucket(c: number): '0' | '1' | '2+' {
  if (c === 0) return '0'
  if (c === 1) return '1'
  return '2+'
}

/**
 * 表層形素性(dep_surface 等)の値を差し替えるフィルタ。生の surface_form を受け取り、
 * 実際に素性値として使う文字列を返す。未指定(undefined)なら素性は素通し(現状の挙動)。
 * 訓練語彙への過適合対策の実験用フックで、学習・推論の両方に同じフィルタを渡す責任は
 * 呼び出し側にある(渡すフィルタが揃っていないと素性キーが一致せずモデルが機能しない)。
 */
export type SurfaceFilter = (raw: string) => string

/**
 * 追加の素性グループ(issue #4)。すべて既定は off で、off のとき extractFeatures の出力は
 * 従来と同一。モデルは学習時の設定を `features` として保持し、推論は同じ設定で抽出する。
 */
export interface FeatureOptions {
  /** 係り元と候補の間にある文節: 用言で終わるものの数、係り元と同じ助詞を持つものの数(0, 1, 2+)。 */
  between?: boolean
  /** 主辞・語尾の basic_form と、主辞の pos_detail_1。 */
  lexical?: boolean
  /** 候補の右で次に係り先になり得る文節の品詞・助詞・語尾活用形と、候補が読点で終わるか。 */
  nextCandidate?: boolean
  /** 係り元語尾×候補主辞品詞×距離、係り元助詞×候補語尾活用形、係り元主辞品詞×候補主辞 basic_form。 */
  conjunctions?: boolean
  /** 一次素性のすべての対(CaboCha / Lindera と同じ)。 */
  allPairs?: boolean
}

/** 一次素性(first)と、手で選んだ組み合わせ素性(conj)。対の展開は first にだけ掛かる。 */
export interface FeatureParts {
  first: string[]
  conj: string[]
}

/** 一次素性の対のキー。文字列キーのモデルと学習の書き出しが共用する。 */
export function pairKey(a: string, b: string): string {
  return `${a}&${b}`
}

const PREDICATE_POS = new Set(['動詞', '形容詞', '助動詞'])

/** 非活用語は表層形と同じ扱い(頻度フィルタを通す)、活用語は basic_form をそのまま使う。 */
function baseForm(token: KuromojiToken, surf: SurfaceFilter): string {
  const base = token.basic_form
  if (base === undefined || base === '*' || base === token.surface_form) {
    return surf(token.surface_form)
  }
  return base
}

/**
 * 文節ペア(係り元→候補係り先)の素性を、一次素性と組み合わせ素性に分けて抽出する。
 * 学習と推論の双方がこの関数だけを使う。partialTree は呼び出し側がデコーダの進行に
 * 合わせて維持する部分木状態(候補が既に受けている依存の情報)。
 */
export function extractFeatureParts(
  bunsetsu: readonly Bunsetsu[],
  depIndex: number,
  headIndex: number,
  partialTree: PartialTree,
  surfaceFilter?: SurfaceFilter,
  options: FeatureOptions = {},
): FeatureParts {
  const dep = bunsetsu[depIndex]
  const head = bunsetsu[headIndex]
  if (dep === undefined || head === undefined) {
    throw new Error(`bunsetsu index out of range: dep=${depIndex} head=${headIndex}`)
  }

  const surf = surfaceFilter ?? ((raw: string) => raw)

  const depHead = headToken(dep)
  const depTail = tailToken(dep)
  const headHead = headToken(head)
  const headTail = tailToken(head)
  const depParticle = particleSurface(dep)
  const headParticle = particleSurface(head)
  const distance = distanceBucket(headIndex - depIndex)

  const prev = depIndex > 0 ? bunsetsu[depIndex - 1] : undefined
  const next = headIndex < bunsetsu.length - 1 ? bunsetsu[headIndex + 1] : undefined

  const first = [
    // 単素性
    `dep_pos=${depHead.pos}`,
    `dep_surface=${surf(depHead.surface_form)}`,
    `dep_tail_surface=${surf(depTail.surface_form)}`,
    `dep_tail_conj=${depTail.conjugated_form}`,
    `dep_particle=${depParticle}`,
    `head_pos=${headHead.pos}`,
    `head_surface=${surf(headHead.surface_form)}`,
    `head_tail_surface=${surf(headTail.surface_form)}`,
    `head_tail_conj=${headTail.conjugated_form}`,
    `head_particle=${headParticle}`,
    `distance=${distance}`,
    `comma_between=${hasCommaBetween(bunsetsu, depIndex, headIndex)}`,
    `head_is_final=${headIndex === bunsetsu.length - 1}`,
    `dep_trailing_punct=${trailingPunctType(dep)}`,
    `head_leading_punct=${leadingPunctType(head)}`,

    // 文脈素性(前後の文節)
    `dep_prev_pos=${prev ? headToken(prev).pos : 'NONE'}`,
    `head_next_pos=${next ? headToken(next).pos : 'NONE'}`,
    `head_next_particle=${next ? particleSurface(next) : 'NONE'}`,
  ]

  const conj = [
    // 組み合わせ素性(conjunction)
    `dep_particle_x_head_pos=${depParticle}|${headHead.pos}`,
    `dep_pos_x_head_pos_x_distance=${depHead.pos}|${headHead.pos}|${distance}`,
    `dep_particle_x_head_tail=${depParticle}|${surf(headTail.surface_form)}`,
    `dep_tail_conj_x_head_pos=${depTail.conjugated_form}|${headHead.pos}`,
    `dep_particle_x_head_surface=${depParticle}|${surf(headHead.surface_form)}`,
    `dep_particle_x_head_has_same=${depParticle}|${partialTree.hasParticle(headIndex, depParticle)}`,
  ]

  // 動的素性(部分木: 候補係り先が既に受けている依存の情報)
  first.push(`head_dep_count=${partialTree.countBucket(headIndex)}`)
  for (const p of CORE_PARTICLES) {
    first.push(`head_has_${p}=${partialTree.hasParticle(headIndex, p)}`)
  }

  if (options.between) {
    let predicates = 0
    let sameParticle = 0
    for (let k = depIndex + 1; k < headIndex; k++) {
      const b = bunsetsu[k]
      if (b === undefined) continue
      if (PREDICATE_POS.has(tailToken(b).pos)) predicates++
      if (depParticle !== 'NONE' && particleSurface(b) === depParticle) sameParticle++
    }
    first.push(
      `between_predicate=${countBucket(predicates)}`,
      `between_same_particle=${depParticle === 'NONE' ? 'NA' : countBucket(sameParticle)}`,
    )
  }

  if (options.lexical) {
    first.push(
      `dep_base=${baseForm(depHead, surf)}`,
      `dep_tail_base=${baseForm(depTail, surf)}`,
      `head_base=${baseForm(headHead, surf)}`,
      `head_tail_base=${baseForm(headTail, surf)}`,
      `dep_pos1=${depHead.pos_detail_1}`,
      `head_pos1=${headHead.pos_detail_1}`,
    )
  }

  if (options.nextCandidate) {
    // 候補の係り先が既に決まっていれば(候補ランキング)それが次の候補、未決定なら
    // (シフトリデュース)右隣の文節。
    const nextIndex = partialTree.headOf(headIndex) ?? headIndex + 1
    const nc = bunsetsu[nextIndex]
    first.push(
      `next_cand_pos=${nc ? headToken(nc).pos : 'NONE'}`,
      `next_cand_particle=${nc ? particleSurface(nc) : 'NONE'}`,
      `next_cand_tail_conj=${nc ? tailToken(nc).conjugated_form : 'NONE'}`,
      `head_comma=${trailingPunctType(head) === '読点'}`,
    )
  }

  if (options.conjunctions) {
    const depEnding = depParticle !== 'NONE' ? depParticle : `conj:${depTail.conjugated_form}`
    conj.push(
      `dep_ending_x_head_pos_x_distance=${depEnding}|${headHead.pos}|${distance}`,
      `dep_particle_x_head_tail_conj=${depParticle}|${headTail.conjugated_form}`,
      `dep_pos_x_head_base=${depHead.pos}|${baseForm(headHead, surf)}`,
    )
  }

  return { first, conj }
}

/**
 * 文節ペアの素性を、線形モデル用の指標素性キー配列として抽出する。options 未指定なら
 * 従来と同じ素性集合。allPairs のときは一次素性のすべての対(pairKey)も含む。
 */
export function extractFeatures(
  bunsetsu: readonly Bunsetsu[],
  depIndex: number,
  headIndex: number,
  partialTree: PartialTree,
  surfaceFilter?: SurfaceFilter,
  options: FeatureOptions = {},
): string[] {
  const { first, conj } = extractFeatureParts(
    bunsetsu,
    depIndex,
    headIndex,
    partialTree,
    surfaceFilter,
    options,
  )
  const features = [...first, ...conj]
  if (options.allPairs) {
    for (let i = 0; i < first.length; i++) {
      for (let j = i + 1; j < first.length; j++) features.push(pairKey(first[i]!, first[j]!))
    }
  }
  return features
}
