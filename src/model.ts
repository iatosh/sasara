import { readFile } from 'node:fs/promises'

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

/** 平均化パーセプトロンで学習した重みを線形和で評価するモデル。 */
export class LinearModel {
  constructor(public readonly data: LinearModelData) {}

  score(features: readonly string[]): number {
    let s = this.data.bias
    for (const f of features) s += this.data.weights[f] ?? 0
    return s
  }

  /**
   * |score| をPlatt較正でP(attach判定が正しい)に変換する。model.jsonにcalibrationが
   * 無ければ較正不能のためNaNを返す(黙って0.5等を返さず、呼び出し側に較正なしを
   * 明示させるため)。
   */
  probability(absScore: number): number {
    const cal = this.data.calibration
    if (!cal) return Number.NaN
    return 1 / (1 + Math.exp(cal.a * absScore + cal.b))
  }

  static async load(path: string): Promise<LinearModel> {
    const raw = await readFile(path, 'utf-8')
    return new LinearModel(JSON.parse(raw) as LinearModelData)
  }
}