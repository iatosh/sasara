import type { Bunsetsu, KuromojiToken } from './types.js'

const FUNCTION_POS = new Set(['助詞', '助動詞'])
const CORE_PARTICLES = ['は', 'が', 'を', 'に', 'で', 'と', 'へ', 'から', 'まで', 'も'] as const

export function headToken(bunsetsu: Bunsetsu): KuromojiToken {
  const independent = bunsetsu.tokens.find(
    (t) => !FUNCTION_POS.has(t.pos) && t.pos !== '記号',
  )
  return independent ?? bunsetsu.tokens[0] ?? bunsetsu.tokens[bunsetsu.tokens.length - 1]!
}

export function tailToken(bunsetsu: Bunsetsu): KuromojiToken {
  const tokens = bunsetsu.tokens
  for (let i = tokens.length - 1; i >= 0; i--) {
    const t = tokens[i]
    if (t !== undefined && t.pos !== '記号') return t
  }
  return tokens[tokens.length - 1]!
}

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

function trailingPunctType(bunsetsu: Bunsetsu): string {
  const last = bunsetsu.tokens[bunsetsu.tokens.length - 1]
  return last?.pos === '記号' ? last.pos_detail_1 || 'symbol' : 'NONE'
}

function leadingPunctType(bunsetsu: Bunsetsu): string {
  const first = bunsetsu.tokens[0]
  return first?.pos === '記号' ? first.pos_detail_1 || 'symbol' : 'NONE'
}

export class PartialTree {
  private readonly particles = new Map<number, Set<string>>()
  private readonly counts = new Map<number, number>()

  record(bunsetsu: readonly Bunsetsu[], depIndex: number, headIndex: number): void {
    const dep = bunsetsu[depIndex]
    if (dep === undefined) return
    const particle = particleSurface(dep)
    const set = this.particles.get(headIndex) ?? new Set<string>()
    set.add(particle)
    this.particles.set(headIndex, set)
    this.counts.set(headIndex, (this.counts.get(headIndex) ?? 0) + 1)
  }

  hasParticle(headIndex: number, particle: string): boolean {
    return this.particles.get(headIndex)?.has(particle) ?? false
  }

  countBucket(headIndex: number): '0' | '1' | '2+' {
    return countBucket(this.counts.get(headIndex) ?? 0)
  }
}

function countBucket(c: number): '0' | '1' | '2+' {
  if (c === 0) return '0'
  if (c === 1) return '1'
  return '2+'
}

export type SurfaceFilter = (raw: string) => string

/**
 * 追加の素性(issue #4)。すべて既定は off で、off のとき extractFeatures の出力は
 * 従来と同一。モデルは学習時の設定を `features` として保持し、推論は同じ設定で抽出する。
 */
export interface FeatureOptions {
  /** 候補の右隣の文節(次に係り先になり得る文節)の品詞・助詞・語尾活用形と、候補が読点で終わるか。 */
  nextCandidate?: boolean
  /** 一次素性のすべての対(CaboCha / Lindera と同じ)。 */
  allPairs?: boolean
  /** 低ランク項(issue #8)が使う、係り元側・係り先側の値を sides として付ける。 */
  sideValues?: boolean
  /** 係り元・係り先の主辞と語尾の品詞細分類を一次素性に足す。 */
  posDetail?: boolean
}

/** 一次素性(first)と、手で選んだ組み合わせ素性(conj)。対の展開は first にだけ掛かる。 */
export interface FeatureParts {
  first: string[]
  conj: string[]
  sides?: SideValues
}

/** 低ランク項の入力: 係り元だけで決まる値、候補係り先だけで決まる値、両者の関係で決まる値。 */
export interface SideValues {
  dep: string[]
  head: string[]
  context: string[]
}

/** 一次素性の対のキー。文字列キーのモデルと学習の書き出しが共用する。 */
export function pairKey(a: string, b: string): string {
  return `${a}&${b}`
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

    `dep_prev_pos=${prev ? headToken(prev).pos : 'NONE'}`,
    `head_next_pos=${next ? headToken(next).pos : 'NONE'}`,
    `head_next_particle=${next ? particleSurface(next) : 'NONE'}`,
  ]

  const conj = [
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

  if (options.nextCandidate) {
    // シフトリデュースでは候補の係り先は未決定なので、次の候補は右隣の文節。
    const nc = next
    first.push(
      `next_cand_pos=${nc ? headToken(nc).pos : 'NONE'}`,
      `next_cand_particle=${nc ? particleSurface(nc) : 'NONE'}`,
      `next_cand_tail_conj=${nc ? tailToken(nc).conjugated_form : 'NONE'}`,
      `head_comma=${trailingPunctType(head) === '読点'}`,
    )
  }

  if (options.posDetail) {
    first.push(
      `dep_pos1=${depHead.pos}-${depHead.pos_detail_1}`,
      `dep_tail_pos1=${depTail.pos}-${depTail.pos_detail_1}`,
      `head_pos1=${headHead.pos}-${headHead.pos_detail_1}`,
      `head_tail_pos1=${headTail.pos}-${headTail.pos_detail_1}`,
    )
  }

  if (options.sideValues) {
    return { first, conj, sides: extractSideValues(bunsetsu, depIndex, headIndex, partialTree) }
  }
  return { first, conj }
}

function posDetail(token: KuromojiToken): string {
  return `${token.pos}-${token.pos_detail_1}`
}

/**
 * 低ランク項(src/lowrank.ts)の値を、係り元側・係り先側・文脈に分けて抽出する。表層形は
 * そのまま返す: 低頻度の値を <RARE> に寄せるのは、学習でも推論でもモデルの値の表(valueRow)。
 */
export function extractSideValues(
  bunsetsu: readonly Bunsetsu[],
  depIndex: number,
  headIndex: number,
  partialTree: PartialTree,
): SideValues {
  const dep = bunsetsu[depIndex]
  const head = bunsetsu[headIndex]
  if (dep === undefined || head === undefined) {
    throw new Error(`bunsetsu index out of range: dep=${depIndex} head=${headIndex}`)
  }
  const depHead = headToken(dep)
  const depTail = tailToken(dep)
  const headHead = headToken(head)
  const headTail = tailToken(head)
  const prev = depIndex > 0 ? bunsetsu[depIndex - 1] : undefined
  const next = headIndex < bunsetsu.length - 1 ? bunsetsu[headIndex + 1] : undefined

  const depValues = [
    `d_pos=${depHead.pos}`,
    `d_pos1=${posDetail(depHead)}`,
    `d_surface=${depHead.surface_form}`,
    `d_base=${depHead.basic_form}`,
    `d_tail_surface=${depTail.surface_form}`,
    `d_tail_pos1=${posDetail(depTail)}`,
    `d_tail_conj=${depTail.conjugated_form}`,
    `d_particle=${particleSurface(dep)}`,
    `d_punct=${trailingPunctType(dep)}`,
    `d_prev_pos=${prev ? headToken(prev).pos : 'NONE'}`,
  ]
  const headValues = [
    `h_pos=${headHead.pos}`,
    `h_pos1=${posDetail(headHead)}`,
    `h_surface=${headHead.surface_form}`,
    `h_base=${headHead.basic_form}`,
    `h_tail_surface=${headTail.surface_form}`,
    `h_tail_pos1=${posDetail(headTail)}`,
    `h_tail_conj=${headTail.conjugated_form}`,
    `h_particle=${particleSurface(head)}`,
    `h_lead_punct=${leadingPunctType(head)}`,
    `h_punct=${trailingPunctType(head)}`,
    `h_final=${headIndex === bunsetsu.length - 1}`,
    `h_next_pos=${next ? headToken(next).pos : 'NONE'}`,
    `h_next_particle=${next ? particleSurface(next) : 'NONE'}`,
    `h_next_tail_conj=${next ? tailToken(next).conjugated_form : 'NONE'}`,
    `h_dep_count=${partialTree.countBucket(headIndex)}`,
  ]
  for (const p of CORE_PARTICLES) {
    if (partialTree.hasParticle(headIndex, p)) headValues.push(`h_has=${p}`)
  }
  const context = [
    `c_distance=${distanceBucket(headIndex - depIndex)}`,
    `c_comma=${hasCommaBetween(bunsetsu, depIndex, headIndex)}`,
  ]
  return { dep: depValues, head: headValues, context }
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
