import { readFile } from 'node:fs/promises'

export interface LinearModelData {
  bias: number
  weights: Record<string, number>
}

/** 平均化パーセプトロンで学習した重みを線形和で評価するモデル。 */
export class LinearModel {
  constructor(public readonly data: LinearModelData) {}

  score(features: readonly string[]): number {
    let s = this.data.bias
    for (const f of features) s += this.data.weights[f] ?? 0
    return s
  }

  static async load(path: string): Promise<LinearModel> {
    const raw = await readFile(path, 'utf-8')
    return new LinearModel(JSON.parse(raw) as LinearModelData)
  }
}