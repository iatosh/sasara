import { tokenize } from 'kuromojin'
import { describe, expect, it } from 'vitest'
import { chunk } from '../src/chunker.js'

async function chunkSurfaces(text: string): Promise<string[]> {
  const tokens = await tokenize(text)
  return chunk([...tokens]).map((b) =>
    b.tokens.map((t) => t.surface_form).join(''),
  )
}

describe('chunk', () => {
  it('splits a sentence with 自立語/付属語, 非自立 verb, compound noun, and 句点', async () => {
    const surfaces = await chunkSurfaces(
      '太郎は花子が読んでいる本を次郎に渡した。',
    )
    expect(surfaces).toEqual([
      '太郎は',
      '花子が',
      '読んでいる',
      '本を',
      '次郎に',
      '渡した。',
    ])
  })

  it('attaches 読点 to the preceding bunsetsu, not the following noun', async () => {
    const surfaces = await chunkSurfaces('私は昨日、公園で走った。')
    expect(surfaces).toEqual(['私は', '昨日、', '公園で', '走った。'])
  })

  it('assigns sequential index and null head by default', async () => {
    const tokens = await tokenize('猫が寝る。')
    const bunsetsu = chunk([...tokens])
    expect(bunsetsu.map((b) => b.index)).toEqual([0, 1])
    expect(bunsetsu.every((b) => b.head === null)).toBe(true)
  })

  it('keeps 接頭詞 attached to the noun it prefixes (お花 stays one bunsetsu)', async () => {
    const surfaces = await chunkSurfaces('お花が咲いた。')
    expect(surfaces).toEqual(['お花が', '咲いた。'])
  })

  it('never produces an empty bunsetsu, even if the first token is a particle', () => {
    const fake = [
      {
        surface_form: 'の',
        pos: '助詞',
        pos_detail_1: '格助詞',
        pos_detail_2: '*',
        pos_detail_3: '*',
      },
    ] as unknown as Parameters<typeof chunk>[0]
    const bunsetsu = chunk(fake)
    expect(bunsetsu).toHaveLength(1)
    expect(bunsetsu[0]?.tokens).toHaveLength(1)
  })
})
