import type { Calibration } from '../src/model.js'

export function fitPlatt(scores: readonly number[], labels: readonly boolean[]): Calibration {
  const n = scores.length
  if (n === 0) throw new Error('fitPlatt requires at least one sample')

  const mean = scores.reduce((s, x) => s + x, 0) / n
  const variance = scores.reduce((s, x) => s + (x - mean) ** 2, 0) / n
  const std = Math.sqrt(variance) || 1
  const xn = scores.map((x) => (x - mean) / std)

  const nPos = labels.filter((l) => l).length
  const nNeg = n - nPos
  const yPos = (nPos + 1) / (nPos + 2)
  const yNeg = 1 / (nNeg + 2)
  const y = labels.map((l) => (l ? yPos : yNeg))

  let a = 0
  let b = 0
  const lr = 0.1
  const iterations = 3000
  for (let it = 0; it < iterations; it++) {
    let gradA = 0
    let gradB = 0
    for (let i = 0; i < n; i++) {
      const z = a * xn[i]! + b
      const p = 1 / (1 + Math.exp(z))
      const diff = y[i]! - p
      gradA += diff * xn[i]!
      gradB += diff
    }
    a -= (lr * gradA) / n
    b -= (lr * gradB) / n
  }

  return { a: a / std, b: b - (a * mean) / std }
}

export function plattProbability(cal: Calibration, absScore: number): number {
  return 1 / (1 + Math.exp(cal.a * absScore + cal.b))
}

export function brierScore(probabilities: readonly number[], labels: readonly boolean[]): number {
  const n = probabilities.length
  if (n === 0) return Number.NaN
  let sum = 0
  for (let i = 0; i < n; i++) {
    const y = labels[i] ? 1 : 0
    sum += (probabilities[i]! - y) ** 2
  }
  return sum / n
}

export interface ReliabilityBin {
  lo: number
  hi: number
  count: number
  meanPredicted: number
  actualRate: number
}

export function reliabilityBins(
  probabilities: readonly number[],
  labels: readonly boolean[],
  bins = 10,
): ReliabilityBin[] {
  const width = 1 / bins
  const buckets: Array<{ count: number; predictedSum: number; correctSum: number }> = Array.from(
    { length: bins },
    () => ({ count: 0, predictedSum: 0, correctSum: 0 }),
  )
  for (let i = 0; i < probabilities.length; i++) {
    const p = probabilities[i]!
    const idx = Math.min(bins - 1, Math.max(0, Math.floor(p / width)))
    const bucket = buckets[idx]!
    bucket.count++
    bucket.predictedSum += p
    bucket.correctSum += labels[i] ? 1 : 0
  }
  return buckets.map((bucket, idx) => ({
    lo: idx * width,
    hi: (idx + 1) * width,
    count: bucket.count,
    meanPredicted: bucket.count > 0 ? bucket.predictedSum / bucket.count : Number.NaN,
    actualRate: bucket.count > 0 ? bucket.correctSum / bucket.count : Number.NaN,
  }))
}
