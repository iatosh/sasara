import { headToken, tailToken, type SurfaceFilter } from '../src/features.js'
import type { Bunsetsu } from '../src/types.js'

const RARE = '<RARE>'
const OFF = '<OFF>'

export const noSurfaceFeatures: SurfaceFilter = () => OFF

export function buildFrequencyFilter(trainGold: readonly Bunsetsu[][], k: number): SurfaceFilter {
  const counts = new Map<string, number>()
  const bump = (surface: string) => counts.set(surface, (counts.get(surface) ?? 0) + 1)
  for (const sentence of trainGold) {
    for (const bunsetsu of sentence) {
      bump(headToken(bunsetsu).surface_form)
      bump(tailToken(bunsetsu).surface_form)
    }
  }
  return (raw: string) => ((counts.get(raw) ?? 0) >= k ? raw : RARE)
}
