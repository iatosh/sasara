import { tokenize } from 'kuromojin'
import { describe, expect, it } from 'vitest'
import { chunk } from '../src/chunker.js'
import { parseRuleBased, validateParse } from '../src/parser.js'
import type { Bunsetsu } from '../src/types.js'

function makeBunsetsu(surfaces: string[]): Bunsetsu[] {
  return surfaces.map((surface, index) => ({
    index,
    tokens: [],
    surface,
    head: null,
  }))
}

async function parseHeads(
  text: string,
): Promise<{ surface: string; head: number | null }[]> {
  const tokens = await tokenize(text)
  const parsed = parseRuleBased(chunk([...tokens]))
  return parsed.map((b) => ({ surface: b.surface, head: b.head }))
}

describe('parseRuleBased', () => {
  it('resolves the classic embedded-relative-clause sentence (は skips the clause, ends up at the matrix verb)', async () => {
    const heads = await parseHeads('太郎は花子が読んでいる本を次郎に渡した。')
    expect(heads).toEqual([
      { surface: '太郎は', head: 5 },
      { surface: '花子が', head: 2 },
      { surface: '読んでいる', head: 3 },
      { surface: '本を', head: 5 },
      { surface: '次郎に', head: 5 },
      { surface: '渡した。', head: null },
    ])
  })

  it('resolves a flat sentence with no embedded clause', async () => {
    const heads = await parseHeads('私は昨日、公園で走った。')
    expect(heads).toEqual([
      { surface: '私は', head: 3 },
      { surface: '昨日、', head: 3 },
      { surface: '公園で', head: 3 },
      { surface: '走った。', head: null },
    ])
  })

  it('leaves a single bunsetsu sentence rootless', async () => {
    const heads = await parseHeads('寝る。')
    expect(heads).toEqual([{ surface: '寝る。', head: null }])
  })

  it('does not mutate the input bunsetsu', async () => {
    const tokens = await tokenize('猫が寝る。')
    const bunsetsu = chunk([...tokens])
    parseRuleBased(bunsetsu)
    expect(bunsetsu.every((b) => b.head === null)).toBe(true)
  })
})

describe('validateParse', () => {
  it('accepts a well-formed backward, non-crossing, single-root parse', async () => {
    const tokens = await tokenize('太郎は花子が読んでいる本を次郎に渡した。')
    const parsed = parseRuleBased(chunk([...tokens]))
    expect(validateParse(parsed)).toBe(true)
  })

  it('rejects a forward (右から左) dependency', () => {
    const bunsetsu = makeBunsetsu(['太郎は', '渡した。'])
    bunsetsu[0]!.head = 1
    bunsetsu[1]!.head = 0
    expect(validateParse(bunsetsu)).toBe(false)
  })

  it('rejects a parse where the last bunsetsu is not the root', () => {
    const bunsetsu = makeBunsetsu(['太郎は', '花子が', '渡した。'])
    bunsetsu[0]!.head = 2
    bunsetsu[1]!.head = 2
    bunsetsu[2]!.head = 1
    expect(validateParse(bunsetsu)).toBe(false)
  })

  it('rejects crossing dependencies', () => {
    const bunsetsu = makeBunsetsu(['a', 'b', 'c', 'd'])
    bunsetsu[0]!.head = 2
    bunsetsu[1]!.head = 3
    bunsetsu[2]!.head = 3
    bunsetsu[3]!.head = null
    expect(validateParse(bunsetsu)).toBe(false)
  })
})
