export function auroc(items: readonly { score: number; positive: boolean }[]): number {
  const nPos = items.filter((i) => i.positive).length
  const nNeg = items.length - nPos
  if (nPos === 0 || nNeg === 0) return Number.NaN

  const sorted = [...items].sort((a, b) => a.score - b.score)
  const ranks = new Array<number>(sorted.length)
  let i = 0
  while (i < sorted.length) {
    let j = i
    while (j < sorted.length && sorted[j]!.score === sorted[i]!.score) j++
    const avgRank = (i + 1 + j) / 2
    for (let k = i; k < j; k++) ranks[k] = avgRank
    i = j
  }

  let rankSumPos = 0
  for (let k = 0; k < sorted.length; k++) {
    if (sorted[k]!.positive) rankSumPos += ranks[k]!
  }
  const u = rankSumPos - (nPos * (nPos + 1)) / 2
  return u / (nPos * nNeg)
}
