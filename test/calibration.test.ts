import { describe, expect, it } from 'vitest'
import {
  brierScore,
  fitPlatt,
  plattProbability,
  reliabilityBins,
} from '../train/calibration.js'

describe('fitPlatt', () => {
  it('recovers a clean separation: high |score| correct, low |score| incorrect', () => {
    const scores: number[] = []
    const labels: boolean[] = []
    for (let i = 0; i < 50; i++) {
      scores.push(0.5) // low score -> should predict low P(correct)
      labels.push(false)
      scores.push(20) // high score -> should predict high P(correct)
      labels.push(true)
    }
    const cal = fitPlatt(scores, labels)
    expect(plattProbability(cal, 20)).toBeGreaterThan(0.8)
    expect(plattProbability(cal, 0.5)).toBeLessThan(0.5)
  })

  it('produces a probability increasing in |score| when higher score correlates with correctness', () => {
    const scores = [1, 5, 10, 15, 20, 25, 30]
    const labels = [false, false, false, true, true, true, true]
    const cal = fitPlatt(scores, labels)
    const low = plattProbability(cal, 1)
    const high = plattProbability(cal, 30)
    expect(high).toBeGreaterThan(low)
  })
})

describe('brierScore', () => {
  it('is 0 for perfect predictions', () => {
    expect(brierScore([1, 0, 1, 0], [true, false, true, false])).toBe(0)
  })

  it('is 1 for perfectly wrong confident predictions', () => {
    expect(brierScore([0, 1], [true, false])).toBe(1)
  })

  it('is 0.25 for a maximally uncertain (p=0.5) prediction either way', () => {
    expect(brierScore([0.5, 0.5], [true, false])).toBeCloseTo(0.25)
  })
})

describe('reliabilityBins', () => {
  it('buckets predictions into equal-width bins and reports actual vs predicted rate', () => {
    // 3 predictions near p=0.9, all correct -> should land in the [0.9,1.0) bin with actualRate=1
    const bins = reliabilityBins([0.91, 0.92, 0.95], [true, true, true], 10)
    const topBin = bins[9]!
    expect(topBin.count).toBe(3)
    expect(topBin.actualRate).toBe(1)
    expect(topBin.meanPredicted).toBeCloseTo((0.91 + 0.92 + 0.95) / 3)
  })

  it('leaves empty bins as NaN rather than 0, so they read as "no data" not "always wrong"', () => {
    const bins = reliabilityBins([0.05], [true], 10)
    expect(bins[9]!.count).toBe(0)
    expect(bins[9]!.actualRate).toBeNaN()
  })
})
