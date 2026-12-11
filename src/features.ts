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
    const c = this.counts.get(headIndex) ?? 0
    if (c === 0) return '0'
    if (c === 1) return '1'
    return '2+'
  }
}

export type SurfaceFilter = (raw: string) => string

export function extractFeatures(
  bunsetsu: readonly Bunsetsu[],
  depIndex: number,
  headIndex: number,
  partialTree: PartialTree,
  surfaceFilter?: SurfaceFilter,
): string[] {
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

  const features = [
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

    `dep_particle_x_head_pos=${depParticle}|${headHead.pos}`,
    `dep_pos_x_head_pos_x_distance=${depHead.pos}|${headHead.pos}|${distance}`,
    `dep_particle_x_head_tail=${depParticle}|${surf(headTail.surface_form)}`,
    `dep_tail_conj_x_head_pos=${depTail.conjugated_form}|${headHead.pos}`,
    `dep_particle_x_head_surface=${depParticle}|${surf(headHead.surface_form)}`,

    `head_dep_count=${partialTree.countBucket(headIndex)}`,
    `dep_particle_x_head_has_same=${depParticle}|${partialTree.hasParticle(headIndex, depParticle)}`,
  ]

  for (const p of CORE_PARTICLES) {
    features.push(`head_has_${p}=${partialTree.hasParticle(headIndex, p)}`)
  }

  return features
}
