import { tokenize } from 'kuromojin'
import { describe, expect, it } from 'vitest'
import { chunk } from '../src/chunker.js'
import { extractFeatureParts, extractFeatures, pairKey, PartialTree } from '../src/features.js'
import type { Bunsetsu } from '../src/types.js'

async function bunsetsuOf(text: string): Promise<Bunsetsu[]> {
  return chunk([...(await tokenize(text))])
}

const BASELINE_NAMES = [
  'dep_pos',
  'dep_surface',
  'dep_tail_surface',
  'dep_tail_conj',
  'dep_particle',
  'head_pos',
  'head_surface',
  'head_tail_surface',
  'head_tail_conj',
  'head_particle',
  'distance',
  'comma_between',
  'head_is_final',
  'dep_trailing_punct',
  'head_leading_punct',
  'dep_prev_pos',
  'head_next_pos',
  'head_next_particle',
  'dep_particle_x_head_pos',
  'dep_pos_x_head_pos_x_distance',
  'dep_particle_x_head_tail',
  'dep_tail_conj_x_head_pos',
  'dep_particle_x_head_surface',
  'head_dep_count',
  'dep_particle_x_head_has_same',
  'head_has_は',
  'head_has_が',
  'head_has_を',
  'head_has_に',
  'head_has_で',
  'head_has_と',
  'head_has_へ',
  'head_has_から',
  'head_has_まで',
  'head_has_も',
]

function names(features: readonly string[]): string[] {
  return features.map((f) => f.slice(0, f.indexOf('=')))
}

describe('extractFeatures options', () => {
  it('returns exactly the 35 baseline templates when no option is given', async () => {
    const b = await bunsetsuOf('太郎は花子が読んだ本を次郎に渡した。')
    const features = extractFeatures(b, 0, 2, new PartialTree())
    expect(names(features).sort()).toEqual([...BASELINE_NAMES].sort())
    expect(extractFeatures(b, 0, 2, new PartialTree(), undefined, {})).toEqual(features)
  })

  it('nextCandidate: describes the right neighbor of the candidate', async () => {
    const b = await bunsetsuOf('太郎は花子が読んだ本を次郎に渡した。')
    const f = extractFeatures(b, 0, 1, new PartialTree(), undefined, { nextCandidate: true })
    expect(f).toContain('next_cand_pos=動詞')
    expect(f).toContain('next_cand_tail_conj=基本形')
    expect(f).toContain('head_comma=false')
    const last = b.length - 1
    const root = extractFeatures(b, 0, last, new PartialTree(), undefined, { nextCandidate: true })
    expect(root).toContain('next_cand_pos=NONE')
  })

  it('allPairs: adds every pair of first-order features and nothing else', async () => {
    const b = await bunsetsuOf('太郎は本を読んだ。')
    const tree = new PartialTree()
    const { first, conj } = extractFeatureParts(b, 0, 1, tree)
    const f = extractFeatures(b, 0, 1, tree, undefined, { allPairs: true })
    const n = first.length
    expect(f.length).toBe(n + conj.length + (n * (n - 1)) / 2)
    expect(f).toContain(pairKey(first[0]!, first[1]!))
    expect(f).not.toContain(pairKey(first[1]!, first[0]!))
  })
})
