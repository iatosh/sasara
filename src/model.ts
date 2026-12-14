import { type FeatureOptions, type FeatureParts, pairKey } from './features.js'
import {
  checkLowRank,
  type LowRankData,
  lowRankFromBytes,
  lowRankFromJSON,
  type LowRankHeader,
  type LowRankJSON,
  lowRankScore,
  lowRankToBytes,
  lowRankToJSON,
} from './lowrank.js'

/** Platt較正の係数。 P(correct) = 1 / (1 + exp(a*x + b)) */
export interface Calibration {
  a: number
  b: number
}

/** 線形分類器の重み。 */
export interface LinearWeights {
  bias: number
  weights: Record<string, number>
}

export interface LinearModelData extends LinearWeights {
  /** dev set で較正済みのPlatt係数。未較正のmodel.jsonでは省略される。 */
  calibration?: Calibration
  /**
   * 文節境界の分類器（src/chunker-model.ts）の重み。あれば loadParser() はこれで文節に分け、
   * 無ければルールベースの chunk() を使う。
   */
  chunker?: LinearWeights
  /** 学習時に有効だった追加の素性グループ。省略時は従来の素性のみ。 */
  features?: FeatureOptions
}

/**
 * 素性ハッシュ版のモデル。素性文字列を fnv1a(文字列) & (2^bits - 1) の位置に写し、
 * Int8 に量子化した重み(実際の重みは table[i] * scale)を引く。一次素性の対は、
 * 2つの素性文字列のハッシュを pairHash で混ぜた位置に写す(対の文字列は作らない)。
 */
export interface HashedModelData {
  bias: number
  bits: number
  scale: number
  table: Int8Array
  calibration?: Calibration
  chunker?: LinearWeights
  features?: FeatureOptions
  /** 低ランク項(issue #8)。あれば attach のスコアに足す。無いモデルは従来どおり。 */
  lowRank?: LowRankData
}

/** ハッシュ版モデルの JSON 形式: 重み表を base64 の文字列で持つ(model/model.json に置ける)。 */
export type HashedModelJSON = Omit<HashedModelData, 'table' | 'lowRank'> & {
  table: string
  lowRank?: LowRankJSON
}

/** loadParser({ model }) が受け取れるモデル: 文字列キーの JSON、ハッシュ版の JSON、ハッシュ版のバイナリ。 */
export type ModelInput = LinearModelData | HashedModelData | HashedModelJSON | Uint8Array

/** デコーダが必要とするモデルの面。文字列キー版とハッシュ版が実装する。 */
export interface ScoringModel {
  readonly features: FeatureOptions
  /** 文節境界の分類器の重み。無いモデルではルールで文節に分ける。 */
  readonly chunker: LinearWeights | undefined
  score(parts: FeatureParts): number
  probability(x: number): number
}

/** 32-bit FNV-1a over UTF-16 code units. */
export function fnv1a(s: string): number {
  let h = 0x811c9dc5
  for (let i = 0; i < s.length; i++) {
    h ^= s.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  return h >>> 0
}

/** 2つの素性ハッシュ(順序つき)から対のハッシュを作る。 */
export function pairHash(a: number, b: number): number {
  let h = Math.imul(a ^ (a >>> 15), 0x85ebca6b) ^ Math.imul(b ^ (b >>> 13), 0xc2b2ae35)
  h ^= h >>> 16
  h = Math.imul(h, 0x27d4eb2f)
  h ^= h >>> 15
  return h >>> 0
}

function platt(cal: Calibration | undefined, x: number): number {
  if (!cal) return Number.NaN
  return 1 / (1 + Math.exp(cal.a * x + cal.b))
}

/** 平均化パーセプトロンで学習した重みを線形和で評価するモデル。 */
export class LinearModel implements ScoringModel {
  readonly features: FeatureOptions

  readonly chunker: LinearWeights | undefined

  constructor(public readonly data: LinearModelData) {
    this.features = data.features ?? {}
    this.chunker = data.chunker
  }

  score(parts: FeatureParts | readonly string[]): number {
    const weights = this.data.weights
    let s = this.data.bias
    if (isStringArray(parts)) {
      for (const f of parts) s += weights[f] ?? 0
      return s
    }
    const { first, conj } = parts
    for (const f of first) s += weights[f] ?? 0
    for (const f of conj) s += weights[f] ?? 0
    if (this.features.allPairs) {
      for (let i = 0; i < first.length; i++) {
        for (let j = i + 1; j < first.length; j++) s += weights[pairKey(first[i]!, first[j]!)] ?? 0
      }
    }
    return s
  }

  probability(x: number): number {
    return platt(this.data.calibration, x)
  }

  static async load(path: string): Promise<LinearModel> {
    const { readFile } = await import('node:fs/promises')
    const raw = await readFile(path, 'utf-8')
    return new LinearModel(JSON.parse(raw) as LinearModelData)
  }
}

function isStringArray(x: FeatureParts | readonly string[]): x is readonly string[] {
  return Array.isArray(x)
}

/**
 * 素性を重み表の位置に写す。学習(ハッシュした空間での学習)と推論が共用する:
 * 一次素性と組み合わせ素性は fnv1a(文字列) & mask、対は pairHash(一次素性のハッシュ2つ) & mask。
 */
export function hashFeatureParts(parts: FeatureParts, allPairs: boolean, mask: number): number[] {
  const { first, conj } = parts
  const out: number[] = []
  const n = first.length
  const hashes: number[] = new Array(n)
  for (let i = 0; i < n; i++) {
    const h = fnv1a(first[i]!)
    hashes[i] = h
    out.push(h & mask)
  }
  for (const f of conj) out.push(fnv1a(f) & mask)
  if (allPairs) {
    for (let i = 0; i < n; i++) {
      const a = hashes[i]!
      for (let j = i + 1; j < n; j++) out.push(pairHash(a, hashes[j]!) & mask)
    }
  }
  return out
}

export class HashedModel implements ScoringModel {
  readonly features: FeatureOptions
  readonly chunker: LinearWeights | undefined
  private readonly mask: number
  private hashes = new Int32Array(64)

  constructor(public readonly data: HashedModelData) {
    if (data.table.length !== 2 ** data.bits) {
      throw new Error(`hashed model table has ${data.table.length} weights, expected 2^${data.bits}`)
    }
    this.features = data.features ?? {}
    if (data.lowRank) {
      checkLowRank(data.lowRank)
      this.features = { ...this.features, sideValues: true }
    }
    this.chunker = data.chunker
    this.mask = data.table.length - 1
  }

  score(parts: FeatureParts): number {
    // hashFeatureParts と同じ位置を、配列を作らずに足し込む(test/model.test.ts が一致を確認する)。
    const { table } = this.data
    const mask = this.mask
    const { first, conj } = parts
    const n = first.length
    if (this.hashes.length < n) this.hashes = new Int32Array(n * 2)
    const hashes = this.hashes
    let sum = 0
    for (let i = 0; i < n; i++) {
      const h = fnv1a(first[i]!)
      hashes[i] = h
      sum += table[h & mask]!
    }
    for (let i = 0; i < conj.length; i++) sum += table[fnv1a(conj[i]!) & mask]!
    if (this.features.allPairs) {
      for (let i = 0; i < n; i++) {
        const a = hashes[i]!
        for (let j = i + 1; j < n; j++) sum += table[pairHash(a, hashes[j]!) & mask]!
      }
    }
    const linear = this.data.bias + sum * this.data.scale
    const lowRank = this.data.lowRank
    if (lowRank === undefined || parts.sides === undefined) return linear
    return linear + lowRankScore(lowRank, parts.sides)
  }

  probability(x: number): number {
    return platt(this.data.calibration, x)
  }
}

const MAGIC = [0x53, 0x53, 0x52, 0x48] // "SSRH"

/** ハッシュ版モデルのバイナリ形式: "SSRH" + ヘッダ長(u32 LE) + JSONヘッダ(UTF-8) + Int8の重み表。 */
export function encodeHashedModel(data: HashedModelData): Uint8Array {
  const { table, lowRank, ...rest } = data
  const header: typeof rest & { lowRank?: LowRankHeader } = rest
  let tail: Uint8Array = new Uint8Array(0)
  if (lowRank) {
    const { keys, vectors: _vectors, ...lowRankRest } = lowRank
    header.lowRank = { ...lowRankRest, rows: keys.length }
    tail = lowRankToBytes(lowRank)
  }
  const headerBytes = new TextEncoder().encode(JSON.stringify(header))
  const out = new Uint8Array(8 + headerBytes.length + table.length + tail.length)
  out.set(MAGIC, 0)
  new DataView(out.buffer).setUint32(4, headerBytes.length, true)
  out.set(headerBytes, 8)
  out.set(new Uint8Array(table.buffer, table.byteOffset, table.length), 8 + headerBytes.length)
  out.set(tail, 8 + headerBytes.length + table.length)
  return out
}

export function isHashedModelBytes(bytes: Uint8Array): boolean {
  return bytes.length >= 8 && MAGIC.every((b, i) => bytes[i] === b)
}

export function decodeHashedModel(bytes: Uint8Array): HashedModelData {
  if (!isHashedModelBytes(bytes)) throw new Error('not a hashed sasara model (bad magic)')
  const headerLength = new DataView(bytes.buffer, bytes.byteOffset, bytes.length).getUint32(4, true)
  const header = JSON.parse(
    new TextDecoder().decode(bytes.subarray(8, 8 + headerLength)),
  ) as Omit<HashedModelData, 'table' | 'lowRank'> & { lowRank?: LowRankHeader }
  const body = bytes.subarray(8 + headerLength)
  if (header.lowRank) {
    const { lowRank, ...rest } = header
    const size = 2 ** rest.bits
    return {
      ...rest,
      table: new Int8Array(body.buffer, body.byteOffset, size),
      lowRank: lowRankFromBytes(lowRank, body.subarray(size)),
    }
  }
  const { lowRank: _none, ...plain } = header
  return { ...plain, table: new Int8Array(body.buffer, body.byteOffset, body.length) }
}

export function hashedModelToJSON(data: HashedModelData): HashedModelJSON {
  const { table, lowRank, ...rest } = data
  let binary = ''
  for (let i = 0; i < table.length; i++) binary += String.fromCharCode(table[i]! & 0xff)
  if (lowRank) return { ...rest, table: btoa(binary), lowRank: lowRankToJSON(lowRank) }
  return { ...rest, table: btoa(binary) }
}

function hashedModelFromJSON(json: HashedModelJSON): HashedModelData {
  const binary = atob(json.table)
  const table = new Int8Array(binary.length)
  for (let i = 0; i < binary.length; i++) table[i] = binary.charCodeAt(i)
  if (json.lowRank) return { ...json, table, lowRank: lowRankFromJSON(json.lowRank) }
  return { ...json, table } as HashedModelData
}

/** どの形式のモデルデータからでも、デコーダが使うモデルを作る。 */
export function createModel(input: ModelInput): LinearModel | HashedModel {
  if (input instanceof Uint8Array) return new HashedModel(decodeHashedModel(input))
  if ('table' in input) {
    return new HashedModel(typeof input.table === 'string' ? hashedModelFromJSON(input as HashedModelJSON) : (input as HashedModelData))
  }
  return new LinearModel(input)
}

/** ファイルからモデルを読み込む(Node専用)。JSON(文字列キー版・ハッシュ版)とハッシュ版バイナリを見分ける。 */
export async function loadModelFile(path: string): Promise<LinearModel | HashedModel> {
  const { readFile } = await import('node:fs/promises')
  const bytes = await readFile(path)
  if (isHashedModelBytes(bytes)) return createModel(new Uint8Array(bytes))
  return createModel(JSON.parse(bytes.toString('utf-8')) as ModelInput)
}
