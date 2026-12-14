import { headToken, tailToken, type SurfaceFilter } from '../src/features.js'
import { encodeSurfaceTable, RARE_SURFACE, type SurfaceTable } from '../src/surface.js'
import type { Bunsetsu } from '../src/types.js'

const RARE = RARE_SURFACE
const OFF = '<OFF>'

export const noSurfaceFeatures: SurfaceFilter = () => OFF

function countSurfaces(trainGold: readonly Bunsetsu[][]): Map<string, number> {
  const counts = new Map<string, number>()
  const bump = (surface: string) => counts.set(surface, (counts.get(surface) ?? 0) + 1)
  for (const sentence of trainGold) {
    for (const bunsetsu of sentence) {
      bump(headToken(bunsetsu).surface_form)
      bump(tailToken(bunsetsu).surface_form)
    }
  }
  return counts
}

export function buildFrequencyFilter(trainGold: readonly Bunsetsu[][], k: number): SurfaceFilter {
  const counts = countSurfaces(trainGold)
  return (raw: string) => ((counts.get(raw) ?? 0) >= k ? raw : RARE)
}

export const SURFACE_TABLE_BITS = 16

/** train で k 回以上出た表層形の表。モデルの features.rareSurface に入れ、学習と推論が同じ表を使う。 */
export function buildSurfaceTable(
  trainGold: readonly Bunsetsu[][],
  k: number,
  bits = SURFACE_TABLE_BITS,
): SurfaceTable {
  const kept: string[] = []
  for (const [surface, count] of countSurfaces(trainGold)) if (count >= k) kept.push(surface)
  return encodeSurfaceTable(kept, bits)
}
