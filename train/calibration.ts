import type { Calibration } from '../src/model.js'

/**
 * Fits Platt scaling P(correct) = 1 / (1 + exp(a*x + b)) to (x=|score|, correct) pairs
 * via batch gradient descent on standardized x (for numerical stability), then maps the
 * fitted coefficients back to raw-x space. This is a 1-feature logistic regression: with
 * p = sigmoid(-z), z = a*x + b (note the sign flip vs the usual sigmoid(z) convention),
 * the cross-entropy loss gradient works out to dL/dz = y - p, so dL/da = (y-p)*x and
 * dL/db = (y-p); the loop below descends -lr * that gradient.
 */
export function fitPlatt(scores: readonly number[], labels: readonly boolean[]): Calibration {
  const n = scores.length
  if (n === 0) throw new Error('fitPlatt requires at least one sample')

  const mean = scores.reduce((s, x) => s + x, 0) / n
  const variance = scores.reduce((s, x) => s + (x - mean) ** 2, 0) / n
  const std = Math.sqrt(variance) || 1
  const xn = scores.map((x) => (x - mean) / std)

  // Platt's target smoothing (Platt 1999): use (N+ +1)/(N+ +2) and 1/(N- +2) instead of
  // raw 0/1 labels. Without this, perfectly (or near-perfectly) separable data drives the
  // unregularized MLE coefficients to +-infinity and the gradient descent below diverges.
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
      const diff = y[i]! - p // dL/dz
      gradA += diff * xn[i]!
      gradB += diff
    }
    a -= (lr * gradA) / n
    b -= (lr * gradB) / n
  }

  // undo standardization: z = a*(x-mean)/std + b = (a/std)*x + (b - a*mean/std)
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
  /** bin lower bound, inclusive */
  lo: number
  /** bin upper bound, exclusive (1.0 on the last bin) */
  hi: number
  count: number
  /** mean predicted probability within the bin */
  meanPredicted: number
  /** actual fraction of correct==true within the bin */
  actualRate: number
}

/** Buckets (predicted probability, actual correctness) pairs into `bins` equal-width bins. */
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
