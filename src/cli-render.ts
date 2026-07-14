import type { Confidence } from './inference.js'
import type { Bunsetsu } from './types.js'

type WithConfidence = Bunsetsu & { confidence?: Confidence | null }

function isFullWidthCodePoint(cp: number): boolean {
  return (
    (cp >= 0x1100 && cp <= 0x115f) || // Hangul Jamo
    (cp >= 0x2e80 && cp <= 0xa4cf && cp !== 0x303f) || // CJK radicals .. Yi (includes hiragana/katakana/kanji)
    (cp >= 0xac00 && cp <= 0xd7a3) || // Hangul syllables
    (cp >= 0xf900 && cp <= 0xfaff) || // CJK compatibility ideographs
    (cp >= 0xff00 && cp <= 0xff60) || // fullwidth forms
    (cp >= 0xffe0 && cp <= 0xffe6)
  )
}

/** Monospace display width, counting CJK/fullwidth characters as 2 columns. */
export function displayWidth(text: string): number {
  let width = 0
  for (const ch of text) {
    width += isFullWidthCodePoint(ch.codePointAt(0)!) ? 2 : 1
  }
  return width
}

/** `(0.91)`, or `(0.91*)` for a forced end-of-sentence merge. Empty string when no confidence is present. */
export function formatConfidence(confidence: Confidence | null | undefined): string {
  if (confidence == null) return ''
  return ` (${confidence.probability.toFixed(2)}${confidence.forced ? '*' : ''})`
}

export interface RenderListOptions {
  confidence?: boolean
  /** false for --chunk output, which has no dependency to show. */
  showHead?: boolean
}

export function renderList(bunsetsu: readonly Bunsetsu[], options: RenderListOptions = {}): string {
  const { confidence = false, showHead = true } = options
  return bunsetsu
    .map((b) => {
      const conf = confidence ? formatConfidence((b as WithConfidence).confidence) : ''
      if (!showHead) return `[${b.index}] ${b.surface}${conf}`
      const target = b.head === null ? '(root)' : `→ ${bunsetsu[b.head]?.surface}`
      return `[${b.index}] ${b.surface}${conf} ${target}`
    })
    .join('\n')
}

export function renderJson(bunsetsu: readonly Bunsetsu[]): string {
  return JSON.stringify(bunsetsu, null, 2)
}

export interface RenderTreeOptions {
  confidence?: boolean
}

const DASH_UNIT = 4

/**
 * CaboCha-flavored dependency tree: one line per bunsetsu in original sentence
 * order, indented by how many earlier bunsetsu still have a pending dependency
 * past this line, with a dash run reaching toward the head (further heads get
 * longer runs). Not a byte-identical reimplementation of CaboCha's own layout
 * algorithm, just a readable approximation of the same visual idea.
 */
export function renderTree(bunsetsu: readonly Bunsetsu[], options: RenderTreeOptions = {}): string {
  const { confidence = false } = options
  const heads = bunsetsu.map((b) => b.head)
  const lines: string[] = []

  for (let i = 0; i < bunsetsu.length; i++) {
    let depth = 0
    for (let j = 0; j < i; j++) {
      if ((heads[j] ?? -1) > i) depth++
    }
    const prefix = '│ '.repeat(depth)
    const conf = confidence ? formatConfidence((bunsetsu[i] as WithConfidence).confidence) : ''
    const text = bunsetsu[i]!.surface + conf
    const head = heads[i]

    if (head === null || head === undefined) {
      lines.push(prefix + text)
      continue
    }
    const jump = head - i
    const targetWidth = jump * DASH_UNIT
    const dashCount = Math.max(1, targetWidth - displayWidth(text))
    lines.push(prefix + text + '-'.repeat(dashCount) + 'D')
  }

  return lines.join('\n')
}
