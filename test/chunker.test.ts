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

  it('keeps する in the bunsetsu of the sahen noun before it', async () => {
    expect(await chunkSurfaces('提案手法は脳波を解析する。')).toEqual([
      '提案手法は',
      '脳波を',
      '解析する。',
    ])
    expect(await chunkSurfaces('部屋を掃除した。')).toEqual(['部屋を', '掃除した。'])
  })

  it('still starts a bunsetsu at する after a particle', async () => {
    expect(await chunkSurfaces('掃除をする。')).toEqual(['掃除を', 'する。'])
  })

  it('keeps する and できる after any noun, not only サ変接続', async () => {
    expect(await chunkSurfaces('データを数値化して保存した。')).toEqual([
      'データを',
      '数値化して',
      '保存した。',
    ])
    expect(await chunkSurfaces('彼は問題を解決できた。')).toEqual(['彼は', '問題を', '解決できた。'])
  })

  it('treats half-width , ! ? as punctuation, although IPAdic tags them 名詞', async () => {
    expect(await chunkSurfaces('幸福の科学側からは,反論が出た。')).toEqual([
      '幸福の',
      '科学側からは,',
      '反論が',
      '出た。',
    ])
    expect(await chunkSurfaces('やめて!')).toEqual(['やめて!'])
    expect(await chunkSurfaces('先日,坂本に行った。')).toEqual(['先日,', '坂本に', '行った。'])
  })

  it('starts a bunsetsu at an opening bracket and keeps the next word with it', async () => {
    expect(await chunkSurfaces('彼は「高台に行く」と言った。')).toEqual([
      '彼は',
      '「高台に',
      '行く」と',
      '言った。',
    ])
    expect(await chunkSurfaces('書店「丸善」に行った。')).toEqual(['書店', '「丸善」に', '行った。'])
  })

  it('keeps nouns joined by ・ or a space in one bunsetsu', async () => {
    expect(await chunkSurfaces('ピート・サンプラスが勝った。')).toEqual([
      'ピート・サンプラスが',
      '勝った。',
    ])
    expect(await chunkSurfaces('Red Hatを使う。')).toEqual(['Red Hatを', '使う。'])
  })

  it('starts a bunsetsu at a formal noun such as もの, こと, ため', async () => {
    expect(await chunkSurfaces('生息するものもいる。')).toEqual(['生息する', 'ものも', 'いる。'])
    expect(await chunkSurfaces('以下のような結果を得た。')).toEqual([
      '以下の',
      'ような',
      '結果を',
      '得た。',
    ])
    expect(await chunkSurfaces('その際に話した。')).toEqual(['その', '際に', '話した。'])
  })

  it('keeps the nominalizer の and よう after a verb in the verb bunsetsu', async () => {
    expect(await chunkSurfaces('走るのが速い。')).toEqual(['走るのが', '速い。'])
    expect(await chunkSurfaces('走るようになった。')).toEqual(['走るように', 'なった。'])
  })

  it('does not join a formal noun and the noun after it', async () => {
    expect(await chunkSurfaces('彼が来たため中止した。')).toEqual([
      '彼が',
      '来た',
      'ため',
      '中止した。',
    ])
  })

  it('keeps ことができる, ことになる, こともある in the bunsetsu of the verb before them', async () => {
    expect(await chunkSurfaces('走ることができた。')).toEqual(['走ることができた。'])
    expect(await chunkSurfaces('行くことになった。')).toEqual(['行くことになった。'])
    expect(await chunkSurfaces('行くこともある。')).toEqual(['行くこともある。'])
    expect(await chunkSurfaces('走ることが好きだ。')).toEqual(['走る', 'ことが', '好きだ。'])
  })

  it('keeps the verb of によると, かもしれない, ではありません with the particle before it', async () => {
    expect(await chunkSurfaces('新聞によると雨が降る。')).toEqual(['新聞によると', '雨が', '降る。'])
    expect(await chunkSurfaces('雨が降るかもしれない。')).toEqual(['雨が', '降るかもしれない。'])
    expect(await chunkSurfaces('これは本ではありません。')).toEqual(['これは', '本ではありません。'])
  })

  it('keeps ために and 際に after a verb in the verb bunsetsu', async () => {
    expect(await chunkSurfaces('勝つために練習した。')).toEqual(['勝つために', '練習した。'])
    expect(await chunkSurfaces('帰る際に連絡した。')).toEqual(['帰る際に', '連絡した。'])
    expect(await chunkSurfaces('雨が降ったため、中止した。')).toEqual([
      '雨が',
      '降った',
      'ため、',
      '中止した。',
    ])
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
