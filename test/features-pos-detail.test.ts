import { tokenize } from 'kuromojin'
import { describe, expect, it } from 'vitest'
import { chunk } from '../src/chunker.js'
import { extractFeatureParts, PartialTree } from '../src/features.js'
import { parseLowRankConfig } from '../train/train-lowrank.js'

describe('posDetail', () => {
  it('adds the POS subcategory of the head and tail tokens of both bunsetsu, and nothing else', async () => {
    const b = chunk([...(await tokenize('太郎は本を読んだ。'))])
    const tree = new PartialTree()
    const plain = extractFeatureParts(b, 0, 2, tree, undefined, { nextCandidate: true })
    const detail = extractFeatureParts(b, 0, 2, tree, undefined, { nextCandidate: true, posDetail: true })
    expect(detail.conj).toEqual(plain.conj)
    expect(detail.first).toEqual([
      ...plain.first,
      'dep_pos1=名詞-固有名詞',
      'dep_tail_pos1=助詞-係助詞',
      'head_pos1=動詞-自立',
      'head_tail_pos1=助動詞-*',
    ])
  })

  it('is the "posdetail" part of a configuration', () => {
    expect(parseLowRankConfig('pairs+next+posdetail+hash18').features).toEqual({
      allPairs: true,
      nextCandidate: true,
      posDetail: true,
    })
  })
})
