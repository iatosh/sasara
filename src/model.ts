import { readFile } from 'node:fs/promises'

/** 文節ペア素性列からスコアを返す評価器。v2でbiaffine等に差し替え可能なIF。 */
export interface ScoringModel {
  score(features: readonly string[]): number
}

export interface LinearModelData {
  bias: number
  weights: Record<string, number>
}

/** 平均化パーセプトロンで学習した重みをそのまま線形和で評価するモデル。 */
export class LinearModel implements ScoringModel {
  constructor(private readonly data: LinearModelData) {}

  score(features: readonly string[]): number {
    let s = this.data.bias
    for (const f of features) s += this.data.weights[f] ?? 0
    return s
  }

  toJSON(): LinearModelData {
    return this.data
  }

  static fromWeights(weights: Record<string, number>, bias = 0): LinearModel {
    return new LinearModel({ bias, weights })
  }

  static async load(path: string): Promise<LinearModel> {
    const raw = await readFile(path, 'utf-8')
    const data = JSON.parse(raw) as LinearModelData
    return new LinearModel(data)
  }
}
