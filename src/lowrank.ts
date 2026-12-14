import type { SideValues } from './features.js'
import { fnv1a } from './model.js'

/**
 * 低ランク項の形(issue #8)。q, k, c は係り元側・係り先側・文脈の値のベクトルの和。
 *   bilinear   q·k
 *   trilinear  Σ_d q_d k_d c_d
 *   fm         3つの側のすべての値の対 Σ_{a<b} v_a·v_b (factorization machine)
 */
export type LowRankForm = 'bilinear' | 'trilinear' | 'fm'

/**
 * 低ランク項の表。値の文字列 1 つが 1 行で、keys は fnv1a(文字列) を int32 として昇順に
 * 並べたもの、vectors は行ごとに rank 個の Int8 (実際の成分は vectors[i] * scale)。
 */
export interface LowRankData {
  rank: number
  scale: number
  form?: LowRankForm
  keys: Int32Array
  vectors: Int8Array
}

export type LowRankJSON = Omit<LowRankData, 'keys' | 'vectors'> & { keys: string; vectors: string }

export type LowRankHeader = Omit<LowRankData, 'keys' | 'vectors'> & { rows: number }

export interface SideRows {
  dep: ArrayLike<number>
  head: ArrayLike<number>
  context: ArrayLike<number>
}

export const RARE_VALUE = '<RARE>'

/** 表に無い値が引く行の文字列: 同じ種類の <RARE>。 */
export function rareValue(value: string): string {
  return value.slice(0, value.indexOf('=') + 1) + RARE_VALUE
}

function findKey(keys: Int32Array, key: number): number {
  let lo = 0
  let hi = keys.length - 1
  while (lo <= hi) {
    const mid = (lo + hi) >>> 1
    const k = keys[mid]!
    if (k === key) return mid
    if (k < key) lo = mid + 1
    else hi = mid - 1
  }
  return -1
}

/** 値の行。表に無い値は同じ種類の <RARE> の行、それも無ければ -1。学習と推論が共用する。 */
export function valueRow(keys: Int32Array, value: string): number {
  const row = findKey(keys, fnv1a(value) | 0)
  return row >= 0 ? row : findKey(keys, fnv1a(rareValue(value)) | 0)
}

export function sideRows(keys: Int32Array, sides: SideValues): SideRows {
  const rowsOf = (values: readonly string[]): number[] => {
    const out: number[] = []
    for (const v of values) {
      const row = valueRow(keys, v)
      if (row >= 0) out.push(row)
    }
    return out
  }
  return { dep: rowsOf(sides.dep), head: rowsOf(sides.head), context: rowsOf(sides.context) }
}

/** vectors の単位での低ランク項。Int8 の表なら結果に scale^lowRankDegree(form) を掛ける。 */
export function lowRankTerm(
  vectors: ArrayLike<number>,
  rank: number,
  rows: SideRows,
  form: LowRankForm = 'bilinear',
): number {
  const { dep, head, context } = rows
  let total = 0
  for (let d = 0; d < rank; d++) {
    let q = 0
    let k = 0
    let c = 0
    let squares = 0
    for (let i = 0; i < dep.length; i++) {
      const v = vectors[dep[i]! * rank + d]!
      q += v
      squares += v * v
    }
    for (let i = 0; i < head.length; i++) {
      const v = vectors[head[i]! * rank + d]!
      k += v
      squares += v * v
    }
    if (form === 'bilinear') {
      total += q * k
      continue
    }
    for (let i = 0; i < context.length; i++) {
      const v = vectors[context[i]! * rank + d]!
      c += v
      squares += v * v
    }
    total += form === 'trilinear' ? q * k * c : ((q + k + c) ** 2 - squares) / 2
  }
  return total
}

export function lowRankDegree(form: LowRankForm = 'bilinear'): number {
  return form === 'trilinear' ? 3 : 2
}

export function lowRankScore(data: LowRankData, sides: SideValues): number {
  return (
    lowRankTerm(data.vectors, data.rank, sideRows(data.keys, sides), data.form) *
    data.scale ** lowRankDegree(data.form)
  )
}

export function checkLowRank(data: LowRankData): void {
  if (data.vectors.length !== data.keys.length * data.rank) {
    throw new Error(
      `low-rank table has ${data.vectors.length} components, expected ${data.keys.length} rows of ${data.rank}`,
    )
  }
}

/** バイナリ形式の末尾に置く部分: keys (int32 LE) の後に vectors (Int8)。 */
export function lowRankToBytes(data: LowRankData): Uint8Array {
  const { keys, vectors } = data
  const out = new Uint8Array(keys.length * 4 + vectors.length)
  const view = new DataView(out.buffer)
  for (let i = 0; i < keys.length; i++) view.setInt32(i * 4, keys[i]!, true)
  out.set(new Uint8Array(vectors.buffer, vectors.byteOffset, vectors.length), keys.length * 4)
  return out
}

export function lowRankFromBytes(header: LowRankHeader, bytes: Uint8Array): LowRankData {
  const { rows, ...rest } = header
  if (bytes.length !== rows * (4 + header.rank)) {
    throw new Error(`low-rank section has ${bytes.length} bytes, expected ${rows * (4 + header.rank)}`)
  }
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.length)
  const keys = new Int32Array(rows)
  for (let i = 0; i < rows; i++) keys[i] = view.getInt32(i * 4, true)
  const body = bytes.subarray(rows * 4)
  return { ...rest, keys, vectors: new Int8Array(body.buffer, body.byteOffset, body.length) }
}

function toBase64(bytes: Uint8Array): string {
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!)
  return btoa(binary)
}

function fromBase64(text: string): Uint8Array {
  const binary = atob(text)
  const bytes = new Uint8Array(binary.length)
  for (let i = 0; i < binary.length; i++) bytes[i] = binary.charCodeAt(i)
  return bytes
}

export function lowRankToJSON(data: LowRankData): LowRankJSON {
  const { keys, vectors, ...rest } = data
  const bytes = lowRankToBytes(data)
  return {
    ...rest,
    keys: toBase64(bytes.subarray(0, keys.length * 4)),
    vectors: toBase64(bytes.subarray(keys.length * 4)),
  }
}

export function lowRankFromJSON(json: LowRankJSON): LowRankData {
  const { keys, vectors, ...rest } = json
  const keyBytes = fromBase64(keys)
  const vectorBytes = fromBase64(vectors)
  const bytes = new Uint8Array(keyBytes.length + vectorBytes.length)
  bytes.set(keyBytes, 0)
  bytes.set(vectorBytes, keyBytes.length)
  return lowRankFromBytes({ ...rest, rows: keyBytes.length / 4 }, bytes)
}
