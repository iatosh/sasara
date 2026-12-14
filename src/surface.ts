export const RARE_SURFACE = '<RARE>'

/**
 * 表層形をそのまま素性に使う語の集合。2^bits ビットの Bloom filter を base64 で持つ
 * (JSON のままモデルに入る)。集合に無い表層形は RARE_SURFACE にまとめる。
 * 学習もこの表を通すので、偽陽性の語は学習でも推論でも同じく表層形のまま扱われる。
 */
export interface SurfaceTable {
  bits: number
  table: string
}

const PROBES = 4

function probe(bytes: Uint8Array, surface: string, write: boolean): boolean {
  let h = 0x811c9dc5
  for (let i = 0; i < surface.length; i++) {
    h ^= surface.charCodeAt(i)
    h = Math.imul(h, 0x01000193)
  }
  const step = Math.imul(h ^ (h >>> 15), 0x85ebca6b) | 1
  const mask = bytes.length * 8 - 1
  for (let i = 0; i < PROBES; i++) {
    const bit = (h + Math.imul(i, step)) & mask
    if (write) bytes[bit >>> 3]! |= 1 << (bit & 7)
    else if ((bytes[bit >>> 3]! & (1 << (bit & 7))) === 0) return false
  }
  return true
}

export function encodeSurfaceTable(kept: Iterable<string>, bits: number): SurfaceTable {
  if (!Number.isInteger(bits) || bits < 3 || bits > 30) {
    throw new Error(`surface table bits must be an integer from 3 to 30, got ${bits}`)
  }
  const bytes = new Uint8Array(2 ** (bits - 3))
  for (const surface of kept) probe(bytes, surface, true)
  let binary = ''
  for (let i = 0; i < bytes.length; i++) binary += String.fromCharCode(bytes[i]!)
  return { bits, table: btoa(binary) }
}

const filters = new WeakMap<SurfaceTable, (raw: string) => string>()

export function surfaceFilterOf(table: SurfaceTable): (raw: string) => string {
  let filter = filters.get(table)
  if (filter === undefined) {
    const binary = atob(table.table)
    if (binary.length !== 2 ** (table.bits - 3)) {
      throw new Error(`surface table has ${binary.length} bytes, expected 2^${table.bits - 3}`)
    }
    const bytes = new Uint8Array(binary.length)
    for (let i = 0; i < bytes.length; i++) bytes[i] = binary.charCodeAt(i)
    filter = (raw) => (probe(bytes, raw, false) ? raw : RARE_SURFACE)
    filters.set(table, filter)
  }
  return filter
}
