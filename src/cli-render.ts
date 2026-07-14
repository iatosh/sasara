import type { Confidence } from './inference.js'
import type { Bunsetsu } from './types.js'

type WithConfidence = Bunsetsu & { confidence?: Confidence | null }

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

/**
 * Root-down dependency tree, `tree`-command style: the sentence-final bunsetsu
 * (head === null) is the top line, and each bunsetsu is nested under its head
 * as a child, recursively. Children are listed in original sentence order.
 * Structure symbols (├── └── │) live only at line start, so nothing needs to
 * line up with the surface text that follows - unlike a CJK-aware end-of-line
 * alignment scheme, this is immune to display-width/font differences.
 */
export function renderTree(bunsetsu: readonly Bunsetsu[], options: RenderTreeOptions = {}): string {
  const { confidence = false } = options
  const childrenByHead = new Map<number, number[]>()
  let rootIndex = -1
  for (const b of bunsetsu) {
    if (b.head === null) {
      rootIndex = b.index
    } else {
      const siblings = childrenByHead.get(b.head)
      if (siblings) siblings.push(b.index)
      else childrenByHead.set(b.head, [b.index])
    }
  }

  const lines: string[] = []
  const visit = (index: number, prefix: string, branch: string): void => {
    const b = bunsetsu[index]!
    const conf = confidence ? formatConfidence((b as WithConfidence).confidence) : ''
    lines.push(`${prefix}${branch}[${b.index}] ${b.surface}${conf}`)

    const children = childrenByHead.get(index) ?? []
    const childPrefix = prefix + (branch === '' ? '' : branch === '└── ' ? '    ' : '│   ')
    children.forEach((childIndex, i) => {
      const isLast = i === children.length - 1
      visit(childIndex, childPrefix, isLast ? '└── ' : '├── ')
    })
  }

  if (rootIndex !== -1) visit(rootIndex, '', '')
  return lines.join('\n')
}
