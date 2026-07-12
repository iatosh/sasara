import { headToken, tailToken, type SurfaceFilter } from '../src/features.js'
import type { Bunsetsu } from '../src/types.js'

const RARE = '<RARE>'
const OFF = '<OFF>'

/** Ablation control: collapses every surface-form feature value to one constant. */
export const noSurfaceFeatures: SurfaceFilter = () => OFF

/**
 * Counts how often each surface form appears as a headToken/tailToken across the
 * training set (the exact two token positions dep_surface/head_surface/*_tail_surface
 * pull from), then returns a filter that passes surface forms seen >= k times through
 * unchanged and collapses everything rarer (including forms unseen at train time) to a
 * shared RARE bucket - the standard frequency-cutoff technique against vocabulary
 * overfitting.
 */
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
