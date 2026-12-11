import { type FeatureOptions, type FeatureParts, pairKey } from './features.js'

/** Platt較正の係数。 P(correct) = 1 / (1 + exp(a*x + b)) */
export interface Calibration {
  a: number
  b: number
}

/** 'shift-reduce': 係る/係らないの二値判定(既定)。'ranking': 候補の中から係り先を選ぶ。 */
export type DecoderKind = 'shift-reduce' | 'ranking'

export interface LinearModelData {
  bias: number
  weights: Record<string, number>
  /** dev set で較正済みのPlatt係数。未較正のmodel.jsonでは省略される。 */
  calibration?: Calibration
  /** 学習時に有効だった追加の素性グループ。省略時は従来の素性のみ。 */
  features?: FeatureOptions
  /** 学習時のデコーダ。省略時は 'shift-reduce'。 */
  decoder?: DecoderKind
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
  features?: FeatureOptions
  decoder?: DecoderKind
}

/** ハッシュ版モデルの JSON 形式: 重み表を base64 の文字列で持つ(model/model.json に置ける)。 */
export type HashedModelJSON = Omit<HashedModelData, 'table'> & { table: string }

/** loadParser({ model }) が受け取れるモデル: 文字列キーの JSON、ハッシュ版の JSON、ハッシュ版のバイナリ。 */
export type ModelInput = LinearModelData | HashedModelData | HashedModelJSON | Uint8Array

/** デコーダが必要とするモデルの面。文字列キー版とハッシュ版が実装する。 */
export interface ScoringModel {
  readonly features: FeatureOptions
  readonly decoder: DecoderKind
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
  readonly decoder: DecoderKind

  constructor(public readonly data: LinearModelData) {
    this.features = data.features ?? {}
    this.decoder = data.decoder ?? 'shift-reduce'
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

  /**
   * スコアをPlatt較正で P(その係り先が正しい) に変換する。シフトリデュースでは |score|、
   * 候補ランキングでは最高点と次点の差を渡す。model.jsonにcalibrationが無ければ較正不能の
   * ためNaNを返す(黙って0.5等を返さず、呼び出し側に較正なしを明示させるため)。
   */
  probability(x: number): number {
    return platt(this.data.calibration, x)
  }

  /**
   * node:fs/promises 経由でファイルから読み込む(Node専用)。ブラウザではファイルシステムが
   * 無いため使えない - fetch() 等で取得したJSONを `new LinearModel(data)` に直接渡すか、
   * loadParser({ model: data }) を使うこと。node:fs/promises は動的importにして、この
   * メソッドを呼ばない限りバンドラがNode専用モジュールの解決を要求しないようにしている。
   */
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
  readonly decoder: DecoderKind
  private readonly mask: number
  private hashes = new Int32Array(64)

  constructor(public readonly data: HashedModelData) {
    if (data.table.length !== 2 ** data.bits) {
      throw new Error(`hashed model table has ${data.table.length} weights, expected 2^${data.bits}`)
    }
    this.features = data.features ?? {}
    this.decoder = data.decoder ?? 'shift-reduce'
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
    return this.data.bias + sum * this.data.scale
  }

  probability(x: number): number {
    return platt(this.data.calibration, x)
  }
}

const MAGIC = [0x53, 0x53, 0x52, 0x48] // "SSRH"

/** ハッシュ版モデルのバイナリ形式: "SSRH" + ヘッダ長(u32 LE) + JSONヘッダ(UTF-8) + Int8の重み表。 */
export function encodeHashedModel(data: HashedModelData): Uint8Array {
  const { table, ...header } = data
  const headerBytes = new TextEncoder().encode(JSON.stringify(header))
  const out = new Uint8Array(8 + headerBytes.length + table.length)
  out.set(MAGIC, 0)
  new DataView(out.buffer).setUint32(4, headerBytes.length, true)
  out.set(headerBytes, 8)
  out.set(new Uint8Array(table.buffer, table.byteOffset, table.length), 8 + headerBytes.length)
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
  ) as Omit<HashedModelData, 'table'>
  const body = bytes.subarray(8 + headerLength)
  return { ...header, table: new Int8Array(body.buffer, body.byteOffset, body.length) }
}

export function hashedModelToJSON(data: HashedModelData): HashedModelJSON {
  const { table, ...rest } = data
  let binary = ''
  for (let i = 0; i < table.length; i++) binary += String.fromCharCode(table[i]! & 0xff)
  return { ...rest, table: btoa(binary) }
}

function hashedModelFromJSON(json: HashedModelJSON): HashedModelData {
  const binary = atob(json.table)
  const table = new Int8Array(binary.length)
  for (let i = 0; i < binary.length; i++) table[i] = binary.charCodeAt(i)
  return { ...json, table }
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
