import { tokenize } from 'kuromojin'
import { describe, expect, it } from 'vitest'
import { chunk } from '../src/chunker.js'
import { loadParser, parseWithModel, type Confidence } from '../src/inference.js'
import { LinearModel } from '../src/model.js'
import type { Bunsetsu } from '../src/types.js'

async function makeBunsetsu(text: string): Promise<Bunsetsu[]> {
  return chunk([...(await tokenize(text))])
}

describe('parseWithModel confidence', () => {
  it('marks forced end-of-sentence merges distinctly from real attach decisions', async () => {
    // bias=-1, no weights: every score() call returns -1, so decide() always
    // returns false (shift). All non-root bunsetsu can only attach via the
    // forced end-of-sentence merge in runShiftReduce, never via a real decide()=true.
    const model = new LinearModel({ bias: -1, weights: {} })
    const bunsetsu = await makeBunsetsu('私は昨日、公園で走った。')
    expect(bunsetsu.length).toBeGreaterThanOrEqual(3)
    const rootIndex = bunsetsu.length - 1

    const result = parseWithModel(bunsetsu, model, true) as Array<
      Bunsetsu & { confidence: Confidence | null }
    >

    // root (last bunsetsu) never attaches - no confidence measured
    expect(result[rootIndex]!.confidence).toBeNull()

    // every preceding bunsetsu was force-merged to root, not decided by the model
    for (const b of result.slice(0, rootIndex)) {
      expect(b.head).toBe(rootIndex)
      expect(b.confidence).not.toBeNull()
      expect(b.confidence!.forced).toBe(true)
      expect(b.confidence!.score).toBe(-1)
    }
  })

  it('does not mark a real positive-score attach as forced', async () => {
    // bias=+1: every score() call is positive, so the first bunsetsu attaches
    // to the second via a real decide()=true, before end-of-sentence is reached.
    const model = new LinearModel({ bias: 1, weights: {} })
    const bunsetsu = await makeBunsetsu('私は昨日、公園で走った。')

    const result = parseWithModel(bunsetsu, model, true) as Array<
      Bunsetsu & { confidence: Confidence | null }
    >

    expect(result[0]!.confidence!.forced).toBe(false)
  })
})

describe('loadParser', () => {
  it('accepts a pre-parsed model object via options.model (no filesystem access) - the browser path', async () => {
    const parser = await loadParser({ model: { bias: 1, weights: {} } })
    const result = await parser.parse('猫が寝る。', true)
    // model-driven decode ran (confidence present), not the rule-based fallback
    expect((result[0] as { confidence?: unknown }).confidence).not.toBeUndefined()
  })

  it('auto-resolves the bundled model when neither model nor modelPath is given', async () => {
    const parser = await loadParser()
    const result = await parser.parse('猫が寝る。', true)
    // real ML confidence present - no silent rule-based fallback
    expect((result[0] as { confidence?: unknown }).confidence).not.toBeUndefined()
  })

  it('throws a descriptive error when the bundled model cannot be resolved', async () => {
    // simulate an environment where node:fs/promises exists but the relative model path
    // doesn't resolve (closest we can get to "browser" without actually removing fs)
    await expect(loadParser({ modelPath: '/nonexistent/model.json' })).rejects.toThrow()
  })
})
