import { describe, expect, it } from 'vitest'
import { displayWidth, formatConfidence, renderJson, renderList, renderTree } from '../src/cli-render.js'
import type { Bunsetsu } from '../src/types.js'

function b(index: number, surface: string, head: number | null, confidence?: unknown): Bunsetsu {
  return { index, tokens: [], surface, head, ...(confidence !== undefined ? { confidence } : {}) } as Bunsetsu
}

describe('displayWidth', () => {
  it('counts ASCII as width 1', () => {
    expect(displayWidth('abc')).toBe(3)
  })

  it('counts CJK as width 2', () => {
    expect(displayWidth('太郎')).toBe(4)
  })

  it('mixes half and full width', () => {
    expect(displayWidth('a太b')).toBe(4)
  })
})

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
  it('renders a root-only single bunsetsu with no dashes', () => {
    expect(renderTree([b(0, '渡した。', null)])).toBe('渡した。')
  })

  it('draws a dash run and D toward a later head', () => {
    const sentence = [b(0, '太郎は', 1), b(1, '渡した。', null)]
    const lines = renderTree(sentence).split('\n')
    expect(lines).toHaveLength(2)
    expect(lines[0]).toMatch(/^太郎は-+D$/)
    expect(lines[1]).toBe('渡した。')
  })

  it('indents a bunsetsu whose head spans over a later line', () => {
    // 0 depends on 2, spanning over line 1, so line 1 should be indented one level
    const sentence = [b(0, '太郎は', 2), b(1, '花子が', 2), b(2, '来た。', null)]
    const lines = renderTree(sentence).split('\n')
    expect(lines[1]!.startsWith('│ ')).toBe(true)
    expect(lines[0]!.startsWith('│')).toBe(false)
  })

  it('appends confidence annotation before the dash run', () => {
    const sentence = [b(0, '太郎は', 1, { score: 2, probability: 0.8, forced: true }), b(1, '来た。', null)]
    const out = renderTree(sentence, { confidence: true })
    expect(out.split('\n')[0]).toMatch(/^太郎は \(0\.80\*\)-+D$/)
  })
})
