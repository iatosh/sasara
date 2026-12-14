import { appendFile, mkdir, readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { extractSideValues, type FeatureOptions, PartialTree, tailToken, headToken } from '../src/features.js'
import { decodeHeads } from '../src/inference.js'
import {
  type LowRankData,
  lowRankDegree,
  type LowRankForm,
  lowRankTerm,
  rareValue,
  type SideRows,
  sideRows,
} from '../src/lowrank.js'
import {
  createModel,
  decodeHashedModel,
  encodeHashedModel,
  fnv1a,
  HashedModel,
  type HashedModelData,
  type ScoringModel,
} from '../src/model.js'
import type { Bunsetsu } from '../src/types.js'
import { buildFrequencyFilter } from './surface-filter.js'
import {
  computeUAS,
  deriveOracleExamples,
  type DevSet,
  fitPrepared,
  loadAlignedGold,
  mulberry32,
  type PreparedTraining,
  prepareTraining,
  serializeFit,
  shuffle,
} from './train.js'

/**
 * Experiment for issue #8: a low-rank pair term on top of the hashed linear scorer.
 *
 *   npx tsx train/train-lowrank.ts pairs+next+hash18 pairs+next+hash18+r16 next+hash18+r16+frozen+logistic
 *
 * A configuration is a list of parts joined by "+":
 *   next, pairs, hash<bits>   the linear model, as in train/ablation-features.ts (hash<bits> is required)
 *   posdetail                 POS subcategory of the head and tail tokens as first-order features
 *   r<rank>                   add the low-rank term; without it the row is the perceptron model itself.
 *                             r0 runs this trainer on the linear part alone
 *   frozen | joint | scratch  the linear part: the perceptron weights kept as they are, the perceptron
 *                             weights trained further, or weights trained from zero together with the
 *                             term (default scratch; on top of the perceptron weights the term learns
 *                             nothing, because they already separate the training decisions)
 *   logistic | hinge          the loss on the attach decision (default hinge)
 *   bilinear | trilinear | fm the form of the term (src/lowrank.ts; default bilinear)
 *   basic                     leave out the values the linear features do not have (POS subcategory,
 *                             basic form, POS of the tail token), to tell the term from the new values
 *   no_<kind>                 leave out one kind of value on both sides, e.g. no_base, no_pos1
 *   <key>=<number>            ep (epochs), lr (vectors), wlr (linear weights), l2, init, alpha
 *                             (the linear score is multiplied by alpha inside the loss), min
 *                             (values seen in fewer bunsetsu are <RARE>), margin, avg (0 or 1)
 *
 * Seeds 1, 2, 3. UAS is on gold bunsetsu boundaries, decoded through the written model the way
 * `npm run bench` decodes. "Unseen" is UAS over the dependents that end in a particle and whose
 * (particle, surface of the gold head) pair is on no gold arc of GSD train. Perceptron models and
 * written models go to LOWRANK_DIR (default .tmp-exp). Set LOWRANK_OUT to append one JSON line per
 * configuration.
 */
const SEEDS = [1, 2, 3]
const SURFACE_THRESHOLD_K = 3
const PERCEPTRON_EPOCHS = 20

export interface LowRankExample {
  ids: Int32Array
  rows: SideRows
  label: boolean
}

export interface LowRankPrepared {
  keys: Int32Array
  examples: LowRankExample[][]
}

/**
 * The side values of every oracle decision, as rows of the value table. A value seen in fewer than
 * minCount bunsetsu of the training data is left out of the table, so valueRow sends it to its
 * <RARE> row, in training and at inference alike.
 */
export function prepareLowRank(
  golds: readonly Bunsetsu[][],
  prepared: PreparedTraining,
  minCount: number,
  keep: (value: string) => boolean = () => true,
): LowRankPrepared {
  const counts = new Map<string, number>()
  const sentences: Array<Array<ReturnType<typeof extractSideValues>>> = []
  for (const bunsetsu of golds) {
    const { examples, consistent } = deriveOracleExamples(bunsetsu)
    if (!consistent) continue
    const seen = new Set<string>()
    const count = (owner: number, values: readonly string[]): void => {
      for (const v of values) {
        const key = `${owner}\u0000${v}`
        if (seen.has(key)) continue
        seen.add(key)
        counts.set(v, (counts.get(v) ?? 0) + 1)
      }
    }
    const tree = new PartialTree()
    sentences.push(
      examples.map((ex) => {
        const sides = extractSideValues(bunsetsu, ex.depIndex, ex.headIndex, tree)
        if (ex.label) tree.record(bunsetsu, ex.depIndex, ex.headIndex)
        count(ex.depIndex, sides.dep)
        count(ex.headIndex, sides.head)
        count(-1, sides.context)
        return sides
      }),
    )
  }
  if (sentences.length !== prepared.binary.length) {
    throw new Error('the low-rank examples do not line up with the prepared training data')
  }

  const hashes = new Set<number>()
  for (const [value, n] of counts) {
    if (keep(value)) hashes.add(fnv1a(n >= minCount ? value : rareValue(value)) | 0)
  }
  const keys = Int32Array.from(hashes).sort()

  const examples = sentences.map((sentence, si) =>
    sentence.map((sides, ei) => {
      const binary = prepared.binary[si]![ei]!
      return { ids: binary.ids, rows: sideRows(keys, sides), label: binary.label }
    }),
  )
  return { keys, examples }
}

export type Loss = 'logistic' | 'hinge'

/** dLoss/dScore for a decision with label y (+1 attach, -1 shift). */
export function lossGradient(loss: Loss, y: number, score: number, margin = 1): number {
  if (loss === 'hinge') return y * score < margin ? -y : 0
  return -y / (1 + Math.exp(y * score))
}

export function lossValue(loss: Loss, y: number, score: number, margin = 1): number {
  if (loss === 'hinge') return Math.max(0, margin - y * score)
  return Math.log1p(Math.exp(-y * score))
}

/**
 * d(lowRankTerm)/d(vector) for every active row, written to out in the order dep rows, head rows,
 * context rows (rank components each). Context rows get zeros in the bilinear form.
 */
export function lowRankGradient(
  vectors: ArrayLike<number>,
  rank: number,
  rows: SideRows,
  form: LowRankForm,
  out: Float64Array,
): void {
  const { dep, head, context } = rows
  const headAt = dep.length * rank
  const contextAt = headAt + head.length * rank
  for (let d = 0; d < rank; d++) {
    let q = 0
    let k = 0
    let c = 0
    for (let i = 0; i < dep.length; i++) q += vectors[dep[i]! * rank + d]!
    for (let i = 0; i < head.length; i++) k += vectors[head[i]! * rank + d]!
    for (let i = 0; i < context.length; i++) c += vectors[context[i]! * rank + d]!
    if (form === 'fm') {
      const all = q + k + c
      for (let i = 0; i < dep.length; i++) out[i * rank + d] = all - vectors[dep[i]! * rank + d]!
      for (let i = 0; i < head.length; i++) {
        out[headAt + i * rank + d] = all - vectors[head[i]! * rank + d]!
      }
      for (let i = 0; i < context.length; i++) {
        out[contextAt + i * rank + d] = all - vectors[context[i]! * rank + d]!
      }
      continue
    }
    const weight = form === 'trilinear' ? c : 1
    for (let i = 0; i < dep.length; i++) out[i * rank + d] = k * weight
    for (let i = 0; i < head.length; i++) out[headAt + i * rank + d] = q * weight
    for (let i = 0; i < context.length; i++) {
      out[contextAt + i * rank + d] = form === 'trilinear' ? q * k : 0
    }
  }
}

function quantile(values: Float64Array, q: number): number {
  const sorted = Float64Array.from(values, Math.abs).sort()
  return sorted[Math.min(sorted.length - 1, Math.floor(q * (sorted.length - 1)))] ?? 0
}

/** Float vectors to the Int8 table of the model; |components| above the clip quantile saturate. */
export function quantizeVectors(
  vectors: Float64Array,
  rank: number,
  keys: Int32Array,
  form: LowRankForm,
  clipQuantile = 1,
): LowRankData {
  const clip = quantile(vectors, clipQuantile) || quantile(vectors, 1)
  const scale = clip === 0 ? 1 : clip / 127
  const table = new Int8Array(vectors.length)
  for (let i = 0; i < table.length; i++) {
    table[i] = Math.max(-127, Math.min(127, Math.round(vectors[i]! / scale)))
  }
  return { rank, scale, ...(form === 'bilinear' ? {} : { form }), keys, vectors: table }
}

function quantizeLinear(weights: Float64Array, clipQuantile: number): { table: Int8Array; scale: number } {
  const clip = quantile(weights, clipQuantile) || quantile(weights, 1)
  const scale = clip === 0 ? 1 : clip / 127
  const table = new Int8Array(weights.length)
  for (let i = 0; i < table.length; i++) {
    table[i] = Math.max(-127, Math.min(127, Math.round(weights[i]! / scale)))
  }
  return { table, scale }
}

export interface LowRankOptions {
  rank: number
  form: LowRankForm
  linear: 'frozen' | 'joint' | 'scratch'
  loss: Loss
  margin: number
  epochs: number
  rate: number
  linearRate: number
  l2: number
  init: number
  alpha: number
  average: boolean
}

export const DEFAULT_LOW_RANK_OPTIONS: LowRankOptions = {
  rank: 16,
  form: 'bilinear',
  linear: 'scratch',
  loss: 'hinge',
  margin: 1,
  epochs: 10,
  rate: 0.05,
  linearRate: 0.02,
  l2: 1e-4,
  init: 0.01,
  alpha: 1,
  average: true,
}

function gaussian(rng: () => number): number {
  const u = Math.max(rng(), 1e-12)
  return Math.sqrt(-2 * Math.log(u)) * Math.cos(2 * Math.PI * rng())
}

function devUAS(model: ScoringModel, dev: DevSet): number {
  return computeUAS(
    dev.bunsetsu.map((b) => decodeHeads(b, model)),
    dev.goldHeads,
  )
}

export interface LowRankFit {
  model: HashedModelData
  bestEpoch: number
  devUAS: number
}

const AVERAGE_EVERY = 256
const LINEAR_CLIP_QUANTILES = [1, 0.9999, 0.999, 0.99]
const VECTOR_CLIP_QUANTILES = [1, 0.9999, 0.999]

/**
 * Trains score = alpha * linear + lowRankTerm by AdaGrad on the oracle decisions. base is the
 * perceptron model the linear part starts from (and stays at when frozen). The written model
 * scores linear + term / alpha, so its linear part keeps the scale of the perceptron.
 */
export function fitLowRank(
  prepared: LowRankPrepared,
  base: HashedModelData,
  dev: DevSet,
  options: LowRankOptions,
  seed: number,
): LowRankFit {
  const { rank, form, alpha } = options
  const rng = mulberry32(seed)
  const size = base.table.length
  const frozen = options.linear === 'frozen'
  const rows = prepared.keys.length

  const w = new Float64Array(size)
  let bias = 0
  if (options.linear !== 'scratch') {
    for (let i = 0; i < size; i++) w[i] = base.table[i]! * base.scale
    bias = base.bias
  }
  const v = new Float64Array(rows * rank)
  for (let i = 0; i < v.length; i++) v[i] = gaussian(rng) * options.init
  if (form === 'trilinear') {
    const contextRows = new Set<number>()
    for (const sentence of prepared.examples) {
      for (const ex of sentence) for (let i = 0; i < ex.rows.context.length; i++) contextRows.add(ex.rows.context[i]!)
    }
    for (const row of contextRows) for (let d = 0; d < rank; d++) v[row * rank + d] = 0.5 + v[row * rank + d]!
  }

  const gw = new Float64Array(frozen ? 0 : size)
  const gv = new Float64Array(v.length)
  let gBias = 0
  const sumW = new Float64Array(frozen || !options.average ? 0 : size)
  const sumV = new Float64Array(options.average ? v.length : 0)
  let sumBias = 0
  let snapshots = 0
  const scratch = new Float64Array(64 * Math.max(rank, 1))

  const linearOf = (ids: Int32Array): number => {
    let s = bias
    for (let i = 0; i < ids.length; i++) s += w[ids[i]!]!
    return s
  }
  const frozenScores = frozen
    ? prepared.examples.map((sentence) => Float64Array.from(sentence, (ex) => linearOf(ex.ids)))
    : undefined

  const toModel = (
    weights: Float64Array,
    b: number,
    vectors: Float64Array,
    linearClip: number,
    vectorClip: number,
  ): HashedModelData => {
    const linear = frozen ? { table: base.table, scale: base.scale } : quantizeLinear(weights, linearClip)
    const model: HashedModelData = {
      bias: frozen ? base.bias : b,
      bits: base.bits,
      scale: linear.scale,
      table: linear.table,
      ...(base.features ? { features: base.features } : {}),
    }
    if (rank > 0) {
      const shrink = alpha ** (-1 / lowRankDegree(form))
      model.lowRank = quantizeVectors(
        vectors.map((x) => x * shrink),
        rank,
        prepared.keys,
        form,
        vectorClip,
      )
    }
    return model
  }

  const order = prepared.examples.map((_, i) => i)
  let step = 0
  let best: { uas: number; epoch: number; w: Float64Array; bias: number; v: Float64Array } | undefined

  for (let epoch = 0; epoch < options.epochs; epoch++) {
    shuffle(order, rng)
    for (const si of order) {
      const sentence = prepared.examples[si]!
      for (let ei = 0; ei < sentence.length; ei++) {
        const ex = sentence[ei]!
        const y = ex.label ? 1 : -1
        const linear = frozenScores ? frozenScores[si]![ei]! : linearOf(ex.ids)
        const term = rank > 0 ? lowRankTerm(v, rank, ex.rows, form) : 0
        const g = lossGradient(options.loss, y, alpha * linear + term, options.margin)
        step++
        if (g !== 0) {
          if (!frozen) {
            const gl = g * alpha
            const g2 = gl * gl
            gBias += g2
            bias -= (options.linearRate * gl) / Math.sqrt(gBias + 1e-8)
            const ids = ex.ids
            for (let i = 0; i < ids.length; i++) {
              const id = ids[i]!
              const acc = gw[id]! + g2
              gw[id] = acc
              w[id] = w[id]! - (options.linearRate * gl) / Math.sqrt(acc + 1e-8)
            }
          }
          if (rank > 0) {
            lowRankGradient(v, rank, ex.rows, form, scratch)
            let at = 0
            for (const side of [ex.rows.dep, ex.rows.head, ex.rows.context]) {
              for (let i = 0; i < side.length; i++) {
                const offset = side[i]! * rank
                for (let d = 0; d < rank; d++) {
                  const grad = g * scratch[at++]! + options.l2 * v[offset + d]!
                  const acc = gv[offset + d]! + grad * grad
                  gv[offset + d] = acc
                  v[offset + d] = v[offset + d]! - (options.rate * grad) / Math.sqrt(acc + 1e-8)
                }
              }
            }
          }
        }
        if (options.average && step % AVERAGE_EVERY === 0) {
          snapshots++
          for (let i = 0; i < sumW.length; i++) sumW[i] = sumW[i]! + w[i]!
          for (let i = 0; i < sumV.length; i++) sumV[i] = sumV[i]! + v[i]!
          sumBias += bias
        }
      }
    }

    const averaged = options.average && snapshots > 0
    const epochW = averaged && !frozen ? sumW.map((x) => x / snapshots) : w
    const epochBias = averaged ? sumBias / snapshots : bias
    const epochV = averaged ? sumV.map((x) => x / snapshots) : v
    const uas = devUAS(new HashedModel(toModel(epochW, epochBias, epochV, 0.9999, 1)), dev)
    if (best === undefined || uas > best.uas) {
      best = { uas, epoch, w: Float64Array.from(epochW), bias: epochBias, v: Float64Array.from(epochV) }
    }
  }
  if (best === undefined) throw new Error('no epochs were run')

  let chosen: { uas: number; model: HashedModelData } | undefined
  for (const linearClip of frozen ? [1] : LINEAR_CLIP_QUANTILES) {
    for (const vectorClip of rank > 0 ? VECTOR_CLIP_QUANTILES : [1]) {
      const model = toModel(best.w, best.bias, best.v, linearClip, vectorClip)
      const uas = devUAS(new HashedModel(model), dev)
      if (chosen === undefined || uas > chosen.uas) chosen = { uas, model }
    }
  }
  return { model: chosen!.model, bestEpoch: best.epoch, devUAS: chosen!.uas }
}

interface Config {
  name: string
  baseName: string
  features: FeatureOptions
  hashBits: number
  /** undefined: the perceptron model itself. */
  lowRank?: LowRankOptions
  minCount: number
  dropKinds: string[]
}

const EXTRA_KINDS = ['pos1', 'base', 'tail_pos1']

const NUMBER_KEYS: Record<string, keyof LowRankOptions | 'min' | 'avg'> = {
  ep: 'epochs',
  lr: 'rate',
  wlr: 'linearRate',
  l2: 'l2',
  init: 'init',
  alpha: 'alpha',
  margin: 'margin',
  min: 'min',
  avg: 'avg',
}

export function parseLowRankConfig(name: string): Config {
  const features: FeatureOptions = {}
  const baseParts: string[] = []
  let hashBits: number | undefined
  let minCount = SURFACE_THRESHOLD_K
  const options: LowRankOptions = { ...DEFAULT_LOW_RANK_OPTIONS }
  let trained = false
  const dropKinds: string[] = []
  for (const part of name.split('+')) {
    const assignment = /^([a-z0-9]+)=(.+)$/.exec(part)
    if (part === 'next' || part === 'pairs' || part === 'posdetail' || /^hash\d+$/.test(part)) {
      if (part === 'next') features.nextCandidate = true
      else if (part === 'posdetail') features.posDetail = true
      else if (part === 'pairs') features.allPairs = true
      else hashBits = Number(part.slice(4))
      baseParts.push(part)
    } else if (/^r\d+$/.test(part)) {
      options.rank = Number(part.slice(1))
      trained = true
    } else if (part === 'frozen' || part === 'joint' || part === 'scratch') options.linear = part
    else if (part === 'logistic' || part === 'hinge') options.loss = part
    else if (part === 'basic') dropKinds.push(...EXTRA_KINDS)
    else if (part.startsWith('no_')) dropKinds.push(part.slice(3))
    else if (part === 'bilinear' || part === 'trilinear' || part === 'fm') options.form = part
    else if (assignment && NUMBER_KEYS[assignment[1]!] !== undefined) {
      const key = NUMBER_KEYS[assignment[1]!]!
      const value = Number(assignment[2])
      if (Number.isNaN(value)) throw new Error(`"${part}" in "${name}" is not a number`)
      if (key === 'min') minCount = value
      else if (key === 'avg') options.average = value !== 0
      else (options[key] as number) = value
    } else throw new Error(`unknown configuration part "${part}" in "${name}"`)
  }
  if (hashBits === undefined) throw new Error(`"${name}" needs hash<bits>: the term sits on a hashed model`)
  return {
    name,
    baseName: baseParts.join('+'),
    features,
    hashBits,
    ...(trained ? { lowRank: options } : {}),
    minCount,
    dropKinds,
  }
}

function particleOf(bunsetsu: Bunsetsu): string {
  const tail = tailToken(bunsetsu)
  return tail.pos === '助詞' ? tail.surface_form : 'NONE'
}

function particleSurfacePair(dep: Bunsetsu, head: Bunsetsu): string | undefined {
  const particle = particleOf(dep)
  return particle === 'NONE' ? undefined : `${particle}\u0000${headToken(head).surface_form}`
}

export function arcPairs(golds: readonly Bunsetsu[][]): Set<string> {
  const pairs = new Set<string>()
  for (const sentence of golds) {
    for (const b of sentence) {
      const head = b.head === null ? undefined : sentence[b.head]
      const pair = head ? particleSurfacePair(b, head) : undefined
      if (pair !== undefined) pairs.add(pair)
    }
  }
  return pairs
}

interface Scores {
  uas: number
  unseenUAS: number
  unseen: number
}

export function scoreSet(model: ScoringModel, set: DevSet, trainPairs: ReadonlySet<string>): Scores {
  const predicted = set.bunsetsu.map((b) => decodeHeads(b, model))
  let unseen = 0
  let unseenCorrect = 0
  set.bunsetsu.forEach((sentence, si) => {
    sentence.forEach((b, i) => {
      const head = b.head === null ? undefined : sentence[b.head]
      const pair = head ? particleSurfacePair(b, head) : undefined
      if (pair === undefined || trainPairs.has(pair)) return
      unseen++
      if (predicted[si]![i] === b.head) unseenCorrect++
    })
  })
  return {
    uas: computeUAS(predicted, set.goldHeads),
    unseenUAS: unseen === 0 ? 0 : unseenCorrect / unseen,
    unseen,
  }
}

async function loadSet(file: string): Promise<DevSet> {
  const bunsetsu = await loadAlignedGold(file)
  return { bunsetsu, goldHeads: bunsetsu.map((s) => s.map((b) => b.head)) }
}

function stat(values: readonly number[]): string {
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  const pct = (x: number): string => (x * 100).toFixed(2)
  return `${pct(mean)} [${pct(Math.min(...values))}–${pct(Math.max(...values))}]`
}

function fileName(name: string): string {
  return name.replace(/[^\w.=+-]+/g, '_')
}

async function main(): Promise<void> {
  const root = path.dirname(fileURLToPath(import.meta.url))
  const dataDir = path.join(root, 'data')
  const outDir = path.resolve(process.env.LOWRANK_DIR ?? path.join(path.dirname(root), '.tmp-exp'))
  const names = process.argv.slice(2)
  if (names.length === 0) throw new Error('give at least one configuration, e.g. "pairs+next+hash18+r16"')
  const configs = names.map(parseLowRankConfig)
  await mkdir(outDir, { recursive: true })

  const trainGold = await loadAlignedGold(path.join(dataDir, 'ja_gsd-ud-train.conllu'))
  const dev = await loadSet(path.join(dataDir, 'ja_gsd-ud-dev.conllu'))
  const test = await loadSet(path.join(dataDir, 'ja_gsd-ud-test.conllu'))
  const pud = await loadSet(path.join(dataDir, 'ja_pud-ud-test.conllu'))
  const surfaceFilter = buildFrequencyFilter(trainGold, SURFACE_THRESHOLD_K)
  const trainPairs = arcPairs(trainGold)

  console.log(
    '| Configuration | GSD dev UAS, mean [min–max] | GSD test UAS | PUD UAS | Unseen pairs: dev | test | PUD | Model bytes |',
  )
  console.log('|---|---|---|---|---|---|---|---|')

  const preparedCache = new Map<string, PreparedTraining>()
  const lowRankCache = new Map<string, LowRankPrepared>()

  for (const config of configs) {
    const started = Date.now()
    let prepared = preparedCache.get(config.baseName)
    const preparedOf = (): PreparedTraining => {
      if (prepared === undefined) {
        prepared = prepareTraining(trainGold, {
          epochs: PERCEPTRON_EPOCHS,
          surfaceFilter,
          features: config.features,
          hashBits: config.hashBits,
        })
        preparedCache.set(config.baseName, prepared)
      }
      return prepared
    }
    const runs = []
    for (const seed of SEEDS) {
      const basePath = path.join(outDir, `base-${fileName(config.baseName)}-s${seed}.bin`)
      let baseBytes: Uint8Array
      try {
        baseBytes = new Uint8Array(await readFile(basePath))
      } catch {
        baseBytes = serializeFit(fitPrepared(preparedOf(), dev, seed))
        await writeFile(basePath, baseBytes)
      }
      let bytes = baseBytes
      let epoch = -1
      if (config.lowRank) {
        const key = `${config.baseName}|${config.minCount}|${config.dropKinds.join(',')}`
        let lowRank = lowRankCache.get(key)
        if (lowRank === undefined) {
          lowRank = prepareLowRank(
            trainGold,
            preparedOf(),
            config.minCount,
            (value) => !config.dropKinds.includes(value.slice(2, value.indexOf('='))),
          )
          lowRankCache.set(key, lowRank)
        }
        const fit = fitLowRank(lowRank, decodeHashedModel(baseBytes), dev, config.lowRank, seed)
        bytes = encodeHashedModel(fit.model)
        epoch = fit.bestEpoch
        await writeFile(path.join(outDir, `${fileName(config.name)}-s${seed}.bin`), bytes)
      }
      const model = createModel(bytes)
      const run = {
        seed,
        dev: scoreSet(model, dev, trainPairs),
        test: scoreSet(model, test, trainPairs),
        pud: scoreSet(model, pud, trainPairs),
        bytes: bytes.length,
        epoch,
      }
      runs.push(run)
      const pct = (x: number): string => (x * 100).toFixed(2)
      console.error(
        `${config.name} seed=${seed}: dev=${pct(run.dev.uas)} test=${pct(run.test.uas)} pud=${pct(run.pud.uas)} ` +
          `unseen dev=${pct(run.dev.unseenUAS)} (n=${run.dev.unseen}) test=${pct(run.test.unseenUAS)} (n=${run.test.unseen}) ` +
          `pud=${pct(run.pud.unseenUAS)} (n=${run.pud.unseen}) bytes=${run.bytes} epoch=${epoch}`,
      )
    }
    console.log(
      `| ${config.name} | ${stat(runs.map((r) => r.dev.uas))} | ${stat(runs.map((r) => r.test.uas))} | ` +
        `${stat(runs.map((r) => r.pud.uas))} | ${stat(runs.map((r) => r.dev.unseenUAS))} | ` +
        `${stat(runs.map((r) => r.test.unseenUAS))} | ${stat(runs.map((r) => r.pud.unseenUAS))} | ` +
        `${Math.round(runs.reduce((a, r) => a + r.bytes, 0) / runs.length).toLocaleString('en-US')} |`,
    )
    if (process.env.LOWRANK_OUT) {
      await appendFile(
        process.env.LOWRANK_OUT,
        `${JSON.stringify({ config: config.name, seconds: (Date.now() - started) / 1000, runs })}\n`,
      )
    }
  }
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
}
