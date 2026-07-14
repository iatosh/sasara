import { describe, expect, it } from 'vitest'
import { formatConfidence, renderJson, renderList, renderTree } from '../src/cli-render.js'
import type { Bunsetsu } from '../src/types.js'

function b(index: number, surface: string, head: number | null, confidence?: unknown): Bunsetsu {
  return { index, tokens: [], surface, head, ...(confidence !== undefined ? { confidence } : {}) } as Bunsetsu
}

describe('formatConfidence', () => {
  it('returns empty string for null/undefined', () => {
    expect(formatConfidence(null)).toBe('')
    expect(formatConfidence(undefined)).toBe('')
  })

  it('formats probability to 2 decimals', () => {
    expect(formatConfidence({ score: 1, probability: 0.9137, forced: false })).toBe(' (0.91)')
  })

  it('marks forced merges with a trailing asterisk', () => {
    expect(formatConfidence({ score: 1, probability: 0.9137, forced: true })).toBe(' (0.91*)')
  })
})

describe('renderList', () => {
  const sentence = [b(0, '太郎は', 1), b(1, '渡した。', null)]

  it('renders index, surface, and target', () => {
    expect(renderList(sentence)).toBe('[0] 太郎は → 渡した。\n[1] 渡した。 (root)')
  })

  it('appends confidence when requested', () => {
    const withConf = [b(0, '太郎は', 1, { score: 2, probability: 0.8, forced: false }), b(1, '渡した。', null)]
    expect(renderList(withConf, { confidence: true })).toBe('[0] 太郎は (0.80) → 渡した。\n[1] 渡した。 (root)')
  })

  it('omits the target column when showHead is false (chunk-only mode)', () => {
    expect(renderList(sentence, { showHead: false })).toBe('[0] 太郎は\n[1] 渡した。')
  })
})

describe('renderJson', () => {
  it('pretty-prints the bunsetsu array', () => {
    const out = renderJson([b(0, '太郎は', null)])
    expect(JSON.parse(out)).toEqual([{ index: 0, tokens: [], surface: '太郎は', head: null }])
  })
})

describe('renderTree', () => {
  it('renders a root-only single bunsetsu with just its index and surface', () => {
    expect(renderTree([b(0, '渡した。', null)])).toBe('[0] 渡した。')
  })

  it('renders the root first, then its child indented one level', () => {
    const sentence = [b(0, '太郎は', 1), b(1, '渡した。', null)]
    expect(renderTree(sentence)).toBe('[1] 渡した。\n└── [0] 太郎は')
  })

  it('lists siblings in original sentence order with ├── and a final └──', () => {
    const sentence = [b(0, '太郎は', 2), b(1, '花子に', 2), b(2, '渡した。', null)]
    expect(renderTree(sentence)).toBe('[2] 渡した。\n├── [0] 太郎は\n└── [1] 花子に')
  })

  it('nests grandchildren under a non-last sibling with a continuing │ prefix', () => {
    const sentence = [b(0, '太郎は', 3), b(1, '本を', 2), b(2, '読んでいる', 3), b(3, '。', null)]
    const lines = renderTree(sentence).split('\n')
    expect(lines).toEqual(['[3] 。', '├── [0] 太郎は', '└── [2] 読んでいる', '    └── [1] 本を'])
  })

  it('appends confidence after the surface text', () => {
    const sentence = [b(0, '太郎は', 1, { score: 2, probability: 0.8, forced: true }), b(1, '来た。', null)]
    const out = renderTree(sentence, { confidence: true })
    expect(out.split('\n')[1]).toBe('└── [0] 太郎は (0.80*)')
  })
})
