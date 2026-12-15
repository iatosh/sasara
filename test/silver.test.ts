import { mkdtemp, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { silverChunks, type SilverChunk } from '../train/silver.js'

const SENTENCES = [
  [
    '# text = 猫が寝る。',
    '1\t猫\t猫\tNOUN\t名詞-普通名詞-一般\t_\t3\tnsubj\t_\tBunsetuBILabel=B|SpaceAfter=No',
    '2\tが\tが\tADP\t助詞-格助詞\t_\t1\tcase\t_\tBunsetuBILabel=I|SpaceAfter=No',
    '3\t寝る\t寝る\tVERB\t動詞-一般\t_\t0\troot\t_\tBunsetuBILabel=B|SpaceAfter=No',
    '4\t。\t。\tPUNCT\t補助記号-句点\t_\t3\tpunct\t_\tBunsetuBILabel=I',
  ],
  [
    '# text = 犬も走った。',
    '1\t犬\t犬\tNOUN\t名詞-普通名詞-一般\t_\t3\tnsubj\t_\tBunsetuBILabel=B|SpaceAfter=No',
    '2\tも\tも\tADP\t助詞-係助詞\t_\t1\tcase\t_\tBunsetuBILabel=I|SpaceAfter=No',
    '3\t走っ\t走る\tVERB\t動詞-一般\t_\t0\troot\t_\tBunsetuBILabel=B|SpaceAfter=No',
    '4\tた\tた\tAUX\t助動詞\t_\t3\taux\t_\tBunsetuBILabel=I',
    '5\t。\t。\tPUNCT\t補助記号-句点\t_\t3\tpunct\t_\tBunsetuBILabel=I',
  ],
  // The root is the first bunsetsu, which the parser cannot produce: read, but not used.
  [
    '# text = 寝る、猫が。',
    '1\t寝る\t寝る\tVERB\t動詞-一般\t_\t0\troot\t_\tBunsetuBILabel=B|SpaceAfter=No',
    '2\t、\t、\tPUNCT\t補助記号-読点\t_\t1\tpunct\t_\tBunsetuBILabel=I|SpaceAfter=No',
    '3\t猫\t猫\tNOUN\t名詞-普通名詞-一般\t_\t1\tnsubj\t_\tBunsetuBILabel=B|SpaceAfter=No',
    '4\tが\tが\tADP\t助詞-格助詞\t_\t3\tcase\t_\tBunsetuBILabel=I|SpaceAfter=No',
    '5\t。\t。\tPUNCT\t補助記号-句点\t_\t1\tpunct\t_\tBunsetuBILabel=I',
  ],
]

let dir: string
let file: string

beforeAll(async () => {
  dir = await mkdtemp(path.join(tmpdir(), 'sasara-silver-'))
  file = path.join(dir, 'silver.conllu')
  await writeFile(file, SENTENCES.map((s) => `${s.join('\n')}\n\n`).join(''), 'utf-8')
})

afterAll(async () => {
  await rm(dir, { recursive: true, force: true })
})

async function collect(chunkSentences: number): Promise<SilverChunk[]> {
  const chunks: SilverChunk[] = []
  for await (const chunk of silverChunks([file], chunkSentences)) chunks.push(chunk)
  return chunks
}

describe('silverChunks', () => {
  it('converts silver CoNLL-U like gold and leaves out sentences the parser cannot produce', async () => {
    const [chunk, ...rest] = await collect(10)
    expect(rest).toHaveLength(0)
    expect(chunk?.read).toBe(3)
    expect(chunk?.sentences.map((s) => s.map((b) => [b.surface, b.head]))).toEqual([
      [
        ['猫が', 1],
        ['寝る。', null],
      ],
      [
        ['犬も', 1],
        ['走った。', null],
      ],
    ])
  })

  it('gives the same sentences whatever the chunk size', async () => {
    const whole = await collect(10)
    const single = await collect(1)
    expect(single).toHaveLength(3)
    expect(single.map((c) => c.read)).toEqual([1, 1, 1])
    expect(single.flatMap((c) => c.sentences)).toEqual(whole.flatMap((c) => c.sentences))
  })
})
