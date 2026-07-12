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
        { start: 0, end: 2, head: 1 },
        { start: 2, end: 5, head: null },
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
      { start: 0, end: 3, head: 1 },
      { start: 3, end: 6, head: null },
    ])
    expect(sentences[1]?.text).toBe('犬も走った。')
    expect(sentences[1]?.bunsetsu).toEqual([
      { start: 0, end: 2, head: 1 },
      { start: 2, end: 6, head: null },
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
      { start: 0, end: 2, head: 1 },
      { start: 2, end: 5, head: null },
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
