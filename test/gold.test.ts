import { describe, expect, it } from 'vitest'
import { parseConlluGold } from '../train/gold.js'

describe('parseConlluGold', () => {
  it('derives bunsetsu boundaries and heads from BunsetuBILabel + UD arcs', () => {
    const conllu = [
      '# text = 猫が寝る。',
      '1\t猫\t猫\tNOUN\t名詞-普通名詞-一般\t_\t3\tnsubj\t_\tBunsetuBILabel=B|SpaceAfter=No',
      '2\tが\tが\tADP\t助詞-格助詞\t_\t1\tcase\t_\tBunsetuBILabel=I|SpaceAfter=No',
      '3\t寝る\t寝る\tVERB\t動詞-一般\t_\t0\troot\t_\tBunsetuBILabel=B|SpaceAfter=No',
      '4\t。\t。\tPUNCT\t補助記号-句点\t_\t3\tpunct\t_\tBunsetuBILabel=I',
      '',
    ].join('\n')

    const sentences = parseConlluGold(conllu)
    expect(sentences).toHaveLength(1)
    expect(sentences[0]).toEqual({
      text: '猫が寝る。',
      bunsetsu: [
        { start: 0, end: 2, head: 1, type: 'D' },
        { start: 2, end: 5, head: null, type: 'D' },
      ],
    })
  })

  it('handles multiple sentences and a relative-clause style nested dependency', () => {
    const conllu = [
      '# text = 花子が読む。',
      '1\t花子\t花子\tPROPN\t名詞-固有名詞-人名-一般\t_\t3\tnsubj\t_\tBunsetuBILabel=B|SpaceAfter=No',
      '2\tが\tが\tADP\t助詞-格助詞\t_\t1\tcase\t_\tBunsetuBILabel=I|SpaceAfter=No',
      '3\t読む\t読む\tVERB\t動詞-一般\t_\t0\troot\t_\tBunsetuBILabel=B|SpaceAfter=No',
      '4\t。\t。\tPUNCT\t補助記号-句点\t_\t3\tpunct\t_\tBunsetuBILabel=I',
      '',
      '# text = 犬も走った。',
      '1\t犬\t犬\tNOUN\t名詞-普通名詞-一般\t_\t3\tnsubj\t_\tBunsetuBILabel=B|SpaceAfter=No',
      '2\tも\tも\tADP\t助詞-係助詞\t_\t1\tcase\t_\tBunsetuBILabel=I|SpaceAfter=No',
      '3\t走っ\t走る\tVERB\t動詞-一般\t_\t0\troot\t_\tBunsetuBILabel=B|SpaceAfter=No',
      '4\tた\tた\tAUX\t助動詞\t_\t3\taux\t_\tBunsetuBILabel=I',
      '5\t。\t。\tPUNCT\t補助記号-句点\t_\t3\tpunct\t_\tBunsetuBILabel=I',
      '',
    ].join('\n')

    const sentences = parseConlluGold(conllu)
    expect(sentences).toHaveLength(2)
    expect(sentences[0]?.text).toBe('花子が読む。')
    expect(sentences[0]?.bunsetsu).toEqual([
      { start: 0, end: 3, head: 1, type: 'D' },
      { start: 3, end: 6, head: null, type: 'D' },
    ])
    expect(sentences[1]?.text).toBe('犬も走った。')
    expect(sentences[1]?.bunsetsu).toEqual([
      { start: 0, end: 2, head: 1, type: 'D' },
      { start: 2, end: 6, head: null, type: 'D' },
    ])
  })

  it('skips multiword token rows (id ranges) and empty nodes (decimal ids)', () => {
    const conllu = [
      '# text = 猫が寝る。',
      '1-2\t猫が\t_\t_\t_\t_\t_\t_\t_\t_',
      '1\t猫\t猫\tNOUN\t名詞-普通名詞-一般\t_\t3\tnsubj\t_\tBunsetuBILabel=B|SpaceAfter=No',
      '2\tが\tが\tADP\t助詞-格助詞\t_\t1\tcase\t_\tBunsetuBILabel=I|SpaceAfter=No',
      '3\t寝る\t寝る\tVERB\t動詞-一般\t_\t0\troot\t_\tBunsetuBILabel=B|SpaceAfter=No',
      '3.1\t省略\t省略\tNOUN\t_\t_\t_\t_\t_\t_',
      '4\t。\t。\tPUNCT\t補助記号-句点\t_\t3\tpunct\t_\tBunsetuBILabel=I',
      '',
    ].join('\n')

    const sentences = parseConlluGold(conllu)
    expect(sentences[0]?.bunsetsu).toEqual([
      { start: 0, end: 2, head: 1, type: 'D' },
      { start: 2, end: 5, head: null, type: 'D' },
    ])
  })

  it('skips (does not throw on) a sentence whose bunsetsu violates the single-subtree invariant, keeping other sentences', () => {
    const conllu = [
      // bunsetsu [1,2] has two exit tokens (both head outside the group) -
      // violates "exactly one exit token per bunsetsu". Some UD annotations
      // (e.g. UD_Japanese-PUD) hit this occasionally; GSD never does.
      '# text = 猫が寝る。',
      '1\t猫\t猫\tNOUN\t名詞-普通名詞-一般\t_\t3\tnsubj\t_\tBunsetuBILabel=B|SpaceAfter=No',
      '2\tが\tが\tADP\t助詞-格助詞\t_\t3\tcase\t_\tBunsetuBILabel=I|SpaceAfter=No',
      '3\t寝る\t寝る\tVERB\t動詞-一般\t_\t0\troot\t_\tBunsetuBILabel=B|SpaceAfter=No',
      '4\t。\t。\tPUNCT\t補助記号-句点\t_\t3\tpunct\t_\tBunsetuBILabel=I',
      '',
      '# text = 犬も走った。',
      '1\t犬\t犬\tNOUN\t名詞-普通名詞-一般\t_\t3\tnsubj\t_\tBunsetuBILabel=B|SpaceAfter=No',
      '2\tも\tも\tADP\t助詞-係助詞\t_\t1\tcase\t_\tBunsetuBILabel=I|SpaceAfter=No',
      '3\t走っ\t走る\tVERB\t動詞-一般\t_\t0\troot\t_\tBunsetuBILabel=B|SpaceAfter=No',
      '4\tた\tた\tAUX\t助動詞\t_\t3\taux\t_\tBunsetuBILabel=I',
      '5\t。\t。\tPUNCT\t補助記号-句点\t_\t3\tpunct\t_\tBunsetuBILabel=I',
      '',
    ].join('\n')

    const sentences = parseConlluGold(conllu)
    expect(sentences).toHaveLength(1)
    expect(sentences[0]?.text).toBe('犬も走った。')
  })

  it('throws a descriptive error when a token is missing BunsetuBILabel', () => {
    const conllu = [
      '# text = 猫が寝る。',
      '1\t猫\t猫\tNOUN\t名詞-普通名詞-一般\t_\t3\tnsubj\t_\tSpaceAfter=No',
      '2\tが\tが\tADP\t助詞-格助詞\t_\t1\tcase\t_\tBunsetuBILabel=I|SpaceAfter=No',
      '3\t寝る\t寝る\tVERB\t動詞-一般\t_\t0\troot\t_\tBunsetuBILabel=B|SpaceAfter=No',
      '4\t。\t。\tPUNCT\t補助記号-句点\t_\t3\tpunct\t_\tBunsetuBILabel=I',
      '',
    ].join('\n')

    expect(() => parseConlluGold(conllu)).toThrow(/BunsetuBILabel/)
  })
})

/** One CoNLL-U token line; `bi` is the BunsetuBILabel. */
function row(id: number, form: string, head: number, deprel: string, bi: 'B' | 'I'): string {
  return `${id}\t${form}\t${form}\tX\t_\t_\t${head}\t${deprel}\t_\tBunsetuBILabel=${bi}|SpaceAfter=No`
}

describe('parseConlluGold: coordination', () => {
  it('makes the first conjunct depend on the second, which takes the outside head', () => {
    // UD: 猫 -conj-> 犬 (to the left), 犬 -nmod-> 家
    const conllu = [
      '# text = 犬と猫の家。',
      row(1, '犬', 5, 'nmod', 'B'),
      row(2, 'と', 1, 'case', 'I'),
      row(3, '猫', 1, 'conj', 'B'),
      row(4, 'の', 3, 'case', 'I'),
      row(5, '家', 0, 'root', 'B'),
      row(6, '。', 5, 'punct', 'I'),
      '',
    ].join('\n')

    expect(parseConlluGold(conllu)[0]?.bunsetsu).toEqual([
      { start: 0, end: 2, head: 1, type: 'P' },
      { start: 2, end: 4, head: 2, type: 'D' },
      { start: 4, end: 6, head: null, type: 'D' },
    ])
  })

  it('chains a three-way coordination left to right', () => {
    // UD: 猫 and 鳥 both -conj-> 犬
    const conllu = [
      '# text = 犬と猫と鳥の家。',
      row(1, '犬', 7, 'nmod', 'B'),
      row(2, 'と', 1, 'case', 'I'),
      row(3, '猫', 1, 'conj', 'B'),
      row(4, 'と', 3, 'case', 'I'),
      row(5, '鳥', 1, 'conj', 'B'),
      row(6, 'の', 5, 'case', 'I'),
      row(7, '家', 0, 'root', 'B'),
      row(8, '。', 7, 'punct', 'I'),
      '',
    ].join('\n')

    expect(parseConlluGold(conllu)[0]?.bunsetsu).toEqual([
      { start: 0, end: 2, head: 1, type: 'P' },
      { start: 2, end: 4, head: 2, type: 'P' },
      { start: 4, end: 6, head: 3, type: 'D' },
      { start: 6, end: 8, head: null, type: 'D' },
    ])
  })

  it('rewrites a coordination nested inside a conjunct', () => {
    // UD: 猫 and 魚 -conj-> 犬 (outer), 鳥 -conj-> 猫 (inner)
    const conllu = [
      '# text = 犬と猫や鳥と魚の家。',
      row(1, '犬', 9, 'nmod', 'B'),
      row(2, 'と', 1, 'case', 'I'),
      row(3, '猫', 1, 'conj', 'B'),
      row(4, 'や', 3, 'case', 'I'),
      row(5, '鳥', 3, 'conj', 'B'),
      row(6, 'と', 5, 'case', 'I'),
      row(7, '魚', 1, 'conj', 'B'),
      row(8, 'の', 7, 'case', 'I'),
      row(9, '家', 0, 'root', 'B'),
      row(10, '。', 9, 'punct', 'I'),
      '',
    ].join('\n')

    expect(parseConlluGold(conllu)[0]?.bunsetsu).toEqual([
      { start: 0, end: 2, head: 1, type: 'P' },
      { start: 2, end: 4, head: 2, type: 'P' },
      { start: 4, end: 6, head: 3, type: 'P' },
      { start: 6, end: 8, head: 4, type: 'D' },
      { start: 8, end: 10, head: null, type: 'D' },
    ])
  })

  it('moves the root to the last conjunct when the first conjunct is the root', () => {
    const conllu = [
      '# text = 犬と猫。',
      row(1, '犬', 0, 'root', 'B'),
      row(2, 'と', 1, 'case', 'I'),
      row(3, '猫', 1, 'conj', 'B'),
      row(4, '。', 3, 'punct', 'I'),
      '',
    ].join('\n')

    expect(parseConlluGold(conllu)[0]?.bunsetsu).toEqual([
      { start: 0, end: 2, head: 1, type: 'P' },
      { start: 2, end: 4, head: null, type: 'D' },
    ])
  })

  it('leaves a leftward dependency that is not conj as it is', () => {
    const conllu = [
      '# text = 寝る、猫が。',
      row(1, '寝る', 0, 'root', 'B'),
      row(2, '、', 1, 'punct', 'I'),
      row(3, '猫', 1, 'nsubj', 'B'),
      row(4, 'が', 3, 'case', 'I'),
      row(5, '。', 3, 'punct', 'I'),
      '',
    ].join('\n')

    expect(parseConlluGold(conllu)[0]?.bunsetsu).toEqual([
      { start: 0, end: 3, head: null, type: 'D' },
      { start: 3, end: 6, head: 0, type: 'D' },
    ])
  })
})
