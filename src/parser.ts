import type { Bunsetsu, KuromojiToken } from './types.js'

export function runShiftReduce(
  n: number,
  decide: (depIndex: number, headIndex: number) => boolean,
  onAttach?: (depIndex: number, headIndex: number) => void,
): Array<number | null> {
  const heads: Array<number | null> = new Array(n).fill(null)
  const stack: number[] = []

  for (let current = 0; current < n; current++) {
    const isFinal = current === n - 1
    while (stack.length > 0) {
      const top = stack[stack.length - 1]!
      if (isFinal || decide(top, current)) {
        heads[top] = current
        onAttach?.(top, current)
        stack.pop()
      } else {
        break
      }
    }
    if (!isFinal) stack.push(current)
  }

  return heads
}

const PREDICATE_POS = new Set(['動詞', '形容詞', '助動詞'])

function tailToken(bunsetsu: Bunsetsu): KuromojiToken | undefined {
  const tokens = bunsetsu.tokens
  for (let i = tokens.length - 1; i >= 0; i--) {
    const t = tokens[i]
    if (t && t.pos !== '記号') return t
  }
  return tokens[tokens.length - 1]
}

function isTopicMarker(token: KuromojiToken | undefined): boolean {
  return token?.pos === '助詞' && token.pos_detail_1 === '係助詞'
}

function isPredicateFinal(token: KuromojiToken | undefined): boolean {
  return token !== undefined && PREDICATE_POS.has(token.pos)
}

function isNounHeaded(bunsetsu: Bunsetsu): boolean {
  return bunsetsu.tokens[0]?.pos === '名詞'
}

export function parseRuleBased(bunsetsu: readonly Bunsetsu[]): Bunsetsu[] {
  const last = bunsetsu.length - 1
  const heads: (number | null)[] = bunsetsu.map(() => null)

  for (let i = 0; i < last; i++) {
    const current = bunsetsu[i]
    if (!current) continue
    const tail = tailToken(current)
    const next = bunsetsu[i + 1]

    if (isTopicMarker(tail)) {
      heads[i] = last
      continue
    }

    if (
      (isPredicateFinal(tail) || tail?.pos === '連体詞') &&
      next &&
      isNounHeaded(next)
    ) {
      heads[i] = i + 1
      continue
    }

    let nearestPredicate: number | undefined
    for (let j = i + 1; j <= last; j++) {
      const candidate = bunsetsu[j]
      if (candidate && isPredicateFinal(tailToken(candidate))) {
        nearestPredicate = j
        break
      }
    }
    heads[i] = nearestPredicate ?? i + 1
  }

  return bunsetsu.map((b, index) => ({ ...b, head: heads[index] ?? null }))
}

export function validateParse(bunsetsu: readonly Bunsetsu[]): boolean {
  const last = bunsetsu.length - 1

  for (const b of bunsetsu) {
    if (b.index === last) {
      if (b.head !== null) return false
    } else {
      if (b.head === null || b.head <= b.index) return false
    }
  }

  for (let i = 0; i < bunsetsu.length; i++) {
    const headI = bunsetsu[i]?.head
    if (headI === null || headI === undefined) continue
    for (let k = i + 1; k < headI; k++) {
      const headK = bunsetsu[k]?.head
      if (headK !== null && headK !== undefined && headK > headI) return false
    }
  }

  return true
}
