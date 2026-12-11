import { tokenize } from 'kuromojin'
import { describe, expect, it } from 'vitest'
import { chunk } from '../src/chunker.js'
import { loadParser, parseWithModel, type Confidence } from '../src/inference.js'
import { LinearModel } from '../src/model.js'
import type { Bunsetsu } from '../src/types.js'

const alwaysShiftModel = new LinearModel({ bias: -1, weights: {} })
const alwaysAttachModel = new LinearModel({ bias: 1, weights: {} })

async function makeBunsetsu(text: string): Promise<Bunsetsu[]> {
  return chunk([...(await tokenize(text))])
}

describe('parseWithModel confidence', () => {
  it('marks forced end-of-sentence merges distinctly from real attach decisions', async () => {
    const bunsetsu = await makeBunsetsu('私は昨日、公園で走った。')
    expect(bunsetsu.length).toBeGreaterThanOrEqual(3)
    const rootIndex = bunsetsu.length - 1

    const result = parseWithModel(bunsetsu, alwaysShiftModel, true) as Array<
      Bunsetsu & { confidence: Confidence | null }
    >

    expect(result[rootIndex]!.confidence).toBeNull()

    for (const b of result.slice(0, rootIndex)) {
      expect(b.head).toBe(rootIndex)
      expect(b.confidence).not.toBeNull()
      expect(b.confidence!.forced).toBe(true)
      expect(b.confidence!.score).toBe(-1)
    }
  })

  it('does not mark a real positive-score attach as forced', async () => {
    const bunsetsu = await makeBunsetsu('私は昨日、公園で走った。')

    const result = parseWithModel(bunsetsu, alwaysAttachModel, true) as Array<
      Bunsetsu & { confidence: Confidence | null }
    >

    expect(result[0]!.confidence!.forced).toBe(false)
  })
})

describe('loadParser', () => {
  it('accepts a pre-parsed model object via options.model (no filesystem access) - the browser path', async () => {
    const parser = await loadParser({ model: { bias: 1, weights: {} } })
    const result = await parser.parse('猫が寝る。', true)
    expect((result[0] as { confidence?: unknown }).confidence).not.toBeUndefined()
  })

  it('auto-resolves the bundled model when neither model nor modelPath is given', async () => {
    const parser = await loadParser()
    const result = await parser.parse('猫が寝る。', true)
    expect((result[0] as { confidence?: unknown }).confidence).not.toBeUndefined()
  })

  it('rejects when modelPath does not exist', async () => {
    await expect(loadParser({ modelPath: '/nonexistent/model.json' })).rejects.toThrow()
  })
})
