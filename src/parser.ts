import type { Bunsetsu, KuromojiToken } from './types.js'

/**
 * Sassano流の線形時間シフトリデュース。decideがtrueを返す限りstack topをcurrentへ
 * 結合(pop)し、falseなら止めてcurrentをpushする。最終文節(root)に到達したら
 * 残っているstackを無条件で全てcurrentへ結合する(根に接続する制約を保証するため)。
 */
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

/**
 * 候補ランキングによる復号。係り元を後ろから2番目の文節から先頭へ順に処理する。係り元 i の
 * 候補は、既存の依存と交差しない j > i: j = i+1 から係り先を根までたどった列。各候補を
 * score で採点し最高点を係り先にする(同点は近い方)。後方係り・非交差・最終文節=根は
 * 構成上つねに満たされる。onAttach には最高点と次点の差(margin、候補が1つなら Infinity)を渡す。
 */
export function decodeRanking(
  n: number,
  score: (depIndex: number, candidateIndex: number) => number,
  onAttach?: (depIndex: number, headIndex: number, margin: number, bestScore: number) => void,
): Array<number | null> {
  const heads: Array<number | null> = new Array(n).fill(null)

  for (let dep = n - 2; dep >= 0; dep--) {
    let best = -1
    let bestScore = Number.NEGATIVE_INFINITY
    let secondScore = Number.NEGATIVE_INFINITY
    let candidate: number | null = dep + 1
    while (candidate !== null) {
      const s = score(dep, candidate)
      if (s > bestScore) {
        secondScore = bestScore
        bestScore = s
        best = candidate
      } else if (s > secondScore) {
        secondScore = s
      }
      candidate = heads[candidate] ?? null
    }
    heads[dep] = best
    onAttach?.(dep, best, bestScore - secondScore, bestScore)
  }

  return heads
}

const PREDICATE_POS =new Set(['動詞', '形容詞', '助動詞'])

/** 文節末尾の実質的な語（末尾の記号を無視した最後の形態素）。 */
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

/**
 * ルールベースの係り受けベースライン。
 * - 係助詞（は・も等）で終わる文節は文末の主節述語へ（トピックは節を飛び越えて主節に係る）
 * - 用言（動詞・形容詞・助動詞）または連体詞で終わり、直後が体言文節なら連体修飾として直後の体言へ
 * - それ以外（体言・格助詞終わりなど）は右側最近傍の用言文節へ
 * - いずれにも該当しなければ隣接文節へフォールバック
 * 制約（後方係り・非交差・最終文節=根）は維持される。
 */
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

/** 係り受け制約を満たすか検証する: 後方係り・非交差・最終文節が根。 */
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
