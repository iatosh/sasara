/** Platt較正の係数。 P(correct) = 1 / (1 + exp(a*|score| + b)) */
export interface Calibration {
  a: number
  b: number
}

export interface LinearModelData {
  bias: number
  weights: Record<string, number>
  /** dev set で較正済みのPlatt係数。未較正のmodel.jsonでは省略される。 */
  calibration?: Calibration
}

export class LinearModel {
  constructor(public readonly data: LinearModelData) {}

  score(features: readonly string[]): number {
    let s = this.data.bias
    for (const f of features) s += this.data.weights[f] ?? 0
    return s
  }

  probability(absScore: number): number {
    const cal = this.data.calibration
    if (!cal) return Number.NaN
    return 1 / (1 + Math.exp(cal.a * absScore + cal.b))
  }

  static async load(path: string): Promise<LinearModel> {
    const { readFile } = await import('node:fs/promises')
    const raw = await readFile(path, 'utf-8')
    return new LinearModel(JSON.parse(raw) as LinearModelData)
  }
}