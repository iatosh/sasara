import { ALL_RULES, startsBunsetsu } from './chunker.js'
import type { LinearModel } from './model.js'
import type { Bunsetsu, KuromojiToken } from './types.js'

/**
 * 表層形素性のフィルタ。null を返した表層形は素性にしない。学習時に低頻度語を落とすために使い、
 * 推論時は指定しない（学習時に落とした語は重みを持たないので、結果は同じになる）。
 */
export type BoundarySurfaceFilter = (surface: string) => string | null

export interface BoundaryFeatureOptions {
  surfaceFilter?: BoundarySurfaceFilter
  /**
   * ルールベースの chunk() がこの位置で文節を始めるかを素性に加える（既定 true）。
   * false は、ルールを見ない分類器との比較実験用。
   */
  ruleFeature?: boolean
}

const WINDOW = [-2, -1, 0, 1] as const

/**
 * 位置 i のトークンが文節を始めるかを判定するための素性。学習（train/train-chunker.ts）と
 * 推論（chunkWithModel）の両方がこの関数だけを使う。
 */
export function boundaryFeatures(
  tokens: readonly KuromojiToken[],
  i: number,
  options: BoundaryFeatureOptions = {},
): string[] {
  const { surfaceFilter, ruleFeature = true } = options
  const features: string[] = []
  for (const offset of WINDOW) {
    const token = tokens[i + offset]
    if (token === undefined) {
      features.push(`p${offset}=<none>`)
      continue
    }
    features.push(
      `p${offset}=${token.pos}`,
      `d${offset}=${token.pos_detail_1}`,
      `c${offset}=${token.conjugated_form}`,
    )
    const surface = surfaceFilter ? surfaceFilter(token.surface_form) : token.surface_form
    if (surface !== null) features.push(`s${offset}=${surface}`)
  }
  const prev = tokens[i - 1]
  const token = tokens[i]
  if (prev !== undefined && token !== undefined) {
    features.push(`pp=${prev.pos}|${token.pos}`, `dp=${prev.pos_detail_1}|${token.pos}`)
  }
  if (ruleFeature) features.push(`r=${startsBunsetsu(tokens, i, ALL_RULES) ? 'B' : 'I'}`)
  return features
}

/**
 * 学習済みの境界分類器で形態素列を文節列に分割する。chunk() と同じ形の結果を返す。
 * 先頭のトークンは必ず文節を始め、以降は分類器のスコアが正のトークンで文節を始める。
 */
export function chunkWithModel(
  tokens: readonly KuromojiToken[],
  model: LinearModel,
  options: BoundaryFeatureOptions = {},
): Bunsetsu[] {
  const groups: KuromojiToken[][] = []
  for (let i = 0; i < tokens.length; i++) {
    const group = groups[groups.length - 1]
    if (group === undefined || model.score(boundaryFeatures(tokens, i, options)) > 0) {
      groups.push([tokens[i]!])
    } else {
      group.push(tokens[i]!)
    }
  }
  return groups.map((group, index) => ({
    index,
    tokens: group,
    surface: group.map((t) => t.surface_form).join(''),
    head: null,
  }))
}
