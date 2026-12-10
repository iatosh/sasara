import { tokenize } from 'kuromojin'
import { describe, expect, it } from 'vitest'
import { chunk } from '../src/chunker.js'
import { bunsetsuSpans, countEndToEnd, type SpanBunsetsu } from '../train/evaluate.js'

describe('countEndToEnd', () => {
  // gold: [0,2) -> [6,9), [2,4) -> [4,6), [4,6) -> [6,9), [6,9) = root
  const gold: SpanBunsetsu[] = [
    { start: 0, end: 2, head: 3 },
    { start: 2, end: 4, head: 2 },
    { start: 4, end: 6, head: 3 },
    { start: 6, end: 9, head: null },
  ]

  it('counts every dependency as correct when spans and heads match gold', () => {
    expect(countEndToEnd(gold, gold)).toEqual({ correct: 3, predicted: 3, gold: 3 })
  })

  it('does not credit a dependency whose dependent or head span is not a gold span', () => {
    // the gold bunsetsu [2,4) is split in two: one wrong boundary at offset 3
    const predicted: SpanBunsetsu[] = [
      { start: 0, end: 2, head: 4 }, // -> [6,9): correct
      { start: 2, end: 3, head: 3 }, // dependent span is not gold
      { start: 3, end: 4, head: 3 }, // dependent span is not gold
      { start: 4, end: 6, head: 4 }, // -> [6,9): correct
      { start: 6, end: 9, head: null },
    ]

    expect(countEndToEnd(predicted, gold)).toEqual({ correct: 2, predicted: 4, gold: 3 })
  })

  it('does not credit a dependency whose head span is not a gold span', () => {
    // [4,6) and [6,9) are merged, so nothing can point at a gold head there
    const predicted: SpanBunsetsu[] = [
      { start: 0, end: 2, head: 2 }, // head span [4,9) is not gold
      { start: 2, end: 4, head: 2 }, // head span [4,9) is not gold
      { start: 4, end: 9, head: null },
    ]

    expect(countEndToEnd(predicted, gold)).toEqual({ correct: 0, predicted: 2, gold: 3 })
  })

  it('does not credit a dependency that points at the wrong gold bunsetsu', () => {
    const predicted: SpanBunsetsu[] = [
      { start: 0, end: 2, head: 1 }, // gold head is [6,9), not [2,4)
      { start: 2, end: 4, head: 2 },
      { start: 4, end: 6, head: 3 },
      { start: 6, end: 9, head: null },
    ]

    expect(countEndToEnd(predicted, gold)).toEqual({ correct: 2, predicted: 3, gold: 3 })
  })
})

describe('bunsetsuSpans', () => {
  it('turns chunked kuromoji tokens into character spans of the original text', async () => {
    const text = '猫が魚を食べる。'
    const bunsetsu = chunk([...(await tokenize(text))])

    const spans = bunsetsuSpans(bunsetsu)

    expect(spans.map((s) => text.slice(s.start, s.end))).toEqual(bunsetsu.map((b) => b.surface))
    expect(spans[0]?.start).toBe(0)
    expect(spans.at(-1)?.end).toBe(text.length)
    expect(spans.map((s) => s.head)).toEqual(bunsetsu.map((b) => b.head))
  })
})
