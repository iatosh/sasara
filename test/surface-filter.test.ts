import { describe, expect, it } from 'vitest'
import { buildFrequencyFilter, noSurfaceFeatures } from '../train/surface-filter.js'
import type { Bunsetsu, KuromojiToken } from '../src/types.js'

function fakeToken(surface: string): KuromojiToken {
  return {
    surface_form: surface,
    pos: '名詞',
    pos_detail_1: '一般',
    pos_detail_2: '',
    pos_detail_3: '',
    conjugated_type: '',
    conjugated_form: '',
    basic_form: surface,
    reading: '',
    pronunciation: '',
  } as KuromojiToken
}

function fakeBunsetsu(surface: string): Bunsetsu {
  return { index: 0, tokens: [fakeToken(surface)], surface, head: null }
}

describe('noSurfaceFeatures', () => {
  it('collapses every surface value to the same constant', () => {
    expect(noSurfaceFeatures('猫')).toBe(noSurfaceFeatures('犬'))
  })
})

describe('buildFrequencyFilter', () => {
  it('passes through surface forms at or above the threshold', () => {
    const gold = [[fakeBunsetsu('猫')], [fakeBunsetsu('猫')]]
    const filter = buildFrequencyFilter(gold, 2)
    expect(filter('猫')).toBe('猫')
  })

  it('collapses surface forms below the threshold to a shared bucket', () => {
    const gold = [[fakeBunsetsu('猫')]]
    const filter = buildFrequencyFilter(gold, 3)
    const rare = filter('猫')
    expect(rare).not.toBe('猫')
    expect(filter('犬')).toBe(rare)
  })

  it('threshold k=1 passes through anything seen at least once', () => {
    const gold = [[fakeBunsetsu('猫')]]
    const filter = buildFrequencyFilter(gold, 1)
    expect(filter('猫')).toBe('猫')
  })
})
