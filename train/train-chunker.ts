import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { gzipSync } from 'node:zlib'
import { chunk } from '../src/chunker.js'
import { type BoundarySurfaceFilter, boundaryFeatures, chunkWithModel } from '../src/chunker-model.js'
import { LinearModel, type LinearWeights } from '../src/model.js'
import { type AlignedSentence, alignAll } from './align.js'
import { type Chunker, evaluate } from './evaluate.js'
import { parseConlluGold } from './gold.js'
import {
  AveragedPerceptronTrainer,
  mulberry32,
  pruneLowWeights,
  roundWeights,
  shuffle,
} from './train.js'

const SEEDS = [1, 2, 3]
export const CHUNKER_EPOCHS = 20
export const CHUNKER_SURFACE_THRESHOLD_K = 3
const PRUNE_THRESHOLD_CANDIDATES = [0, 0.005, 0.01, 0.02, 0.05, 0.1, 0.2, 0.5, 1, 2, 3, 5]
/** Pruning may cost at most this much boundary F1 on dev (0.05 points). */
const PRUNE_F1_TOLERANCE = 0.0005

export async function loadAligned(conlluPath: string): Promise<AlignedSentence[]> {
  const golds = parseConlluGold(await readFile(conlluPath, 'utf-8'))
  return (await alignAll(golds)).sentences
}

/** For each token, whether it starts a bunsetsu in gold. */
export function boundaryLabels(sentence: AlignedSentence): boolean[] {
  const labels: boolean[] = []
  for (const bunsetsu of sentence.bunsetsu) {
    bunsetsu.tokens.forEach((_, k) => labels.push(k === 0))
  }
  return labels
}

/** Surface forms seen fewer than k times in training produce no surface feature. */
export function buildBoundarySurfaceFilter(
  sentences: readonly AlignedSentence[],
  k: number,
): BoundarySurfaceFilter {
  const counts = new Map<string, number>()
  for (const sentence of sentences) {
    for (const token of sentence.tokens) {
      counts.set(token.surface_form, (counts.get(token.surface_form) ?? 0) + 1)
    }
  }
  return (surface) => ((counts.get(surface) ?? 0) >= k ? surface : null)
}

export interface BoundaryScore {
  precision: number
  recall: number
  f1: number
}

/** Boundary precision, recall, and F1 of a chunker, counted as train/evaluate.ts does. */
export function scoreBoundaries(
  sentences: readonly AlignedSentence[],
  chunker: Chunker,
): BoundaryScore {
  let tp = 0
  let fp = 0
  let fn = 0
  for (const sentence of sentences) {
    const gold = boundaryLabels(sentence)
    const predicted: boolean[] = []
    for (const bunsetsu of chunker(sentence.tokens)) {
      bunsetsu.tokens.forEach((_, k) => predicted.push(k === 0))
    }
    for (let i = 1; i < gold.length; i++) {
      if (predicted[i] && gold[i]) tp++
      else if (predicted[i]) fp++
      else if (gold[i]) fn++
    }
  }
  const precision = tp === 0 ? 0 : tp / (tp + fp)
  const recall = tp === 0 ? 0 : tp / (tp + fn)
  const f1 = precision + recall === 0 ? 0 : (2 * precision * recall) / (precision + recall)
  return { precision, recall, f1 }
}

export interface ChunkerTrainReport {
  data: LinearWeights
  bestEpoch: number
  /** Boundary F1 on dev before pruning and rounding. */
  bestDevF1: number
  pruneThreshold: number
}

/**
 * Averaged perceptron that decides, for each token after the first, whether it starts a
 * bunsetsu. The epoch and the pruning threshold are chosen by boundary F1 on dev.
 */
export function trainChunker(
  train: readonly AlignedSentence[],
  dev: readonly AlignedSentence[],
  options: {
    epochs: number
    seed: number
    surfaceFilter?: BoundarySurfaceFilter
    /** false trains the classifier without the rule chunker's decision as a feature. */
    ruleFeature?: boolean
  },
): ChunkerTrainReport {
  const ruleFeature = options.ruleFeature ?? true
  const examples = train.map((sentence) => {
    const labels = boundaryLabels(sentence)
    const rows: Array<{ features: string[]; label: boolean }> = []
    for (let i = 1; i < sentence.tokens.length; i++) {
      rows.push({
        features: boundaryFeatures(sentence.tokens, i, {
          surfaceFilter: options.surfaceFilter,
          ruleFeature,
        }),
        label: labels[i] === true,
      })
    }
    return rows
  })

  const devF1 = (data: LinearWeights): number => {
    const model = new LinearModel(data)
    return scoreBoundaries(dev, (tokens) => chunkWithModel(tokens, model, { ruleFeature })).f1
  }

  const trainer = new AveragedPerceptronTrainer()
  const order = examples.map((_, i) => i)
  const rng = mulberry32(options.seed)
  let bestEpoch = -1
  let bestDevF1 = -1
  let bestSnapshot: LinearWeights = { bias: 0, weights: {} }

  for (let epoch = 0; epoch < options.epochs; epoch++) {
    shuffle(order, rng)
    for (const si of order) {
      for (const example of examples[si]!) trainer.observe(example.features, example.label)
    }
    const snapshot = trainer.snapshot()
    const f1 = devF1(snapshot)
    if (f1 > bestDevF1) {
      bestDevF1 = f1
      bestEpoch = epoch
      bestSnapshot = snapshot
    }
  }

  let pruneThreshold = 0
  for (const threshold of PRUNE_THRESHOLD_CANDIDATES) {
    const f1 = devF1(roundWeights(pruneLowWeights(bestSnapshot, threshold), 3))
    if (bestDevF1 - f1 <= PRUNE_F1_TOLERANCE) pruneThreshold = threshold
  }

  return {
    data: roundWeights(pruneLowWeights(bestSnapshot, pruneThreshold), 3),
    bestEpoch,
    bestDevF1,
    pruneThreshold,
  }
}

function pct(x: number): string {
  return (x * 100).toFixed(2)
}

function meanAndRange(values: readonly number[]): string {
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  return `${pct(mean)} [${pct(Math.min(...values))}-${pct(Math.max(...values))}]`
}

/**
 * Compares three chunkers on GSD dev: the rules (chunk()), a classifier that sees only the
 * tokens, and the same classifier with the rule decision as one more feature. The classifiers
 * are trained with seeds 1, 2, 3. Columns: boundary scores, end-to-end scores with the parser
 * model in model/model.json, and the bytes the chunker weights add.
 */
async function main(): Promise<void> {
  const root = path.dirname(fileURLToPath(import.meta.url))
  const dataDir = path.join(root, 'data')
  const devPath = path.join(dataDir, 'ja_gsd-ud-dev.conllu')
  const parserModelPath = path.join(path.dirname(root), 'model', 'model.json')

  const train = await loadAligned(path.join(dataDir, 'ja_gsd-ud-train.conllu'))
  const dev = await loadAligned(devPath)
  const surfaceFilter = buildBoundarySurfaceFilter(train, CHUNKER_SURFACE_THRESHOLD_K)

  console.log(
    '| Chunker | Boundary P | Boundary R | Boundary F1 | End-to-end P | End-to-end R | End-to-end F1 | Added bytes | Gzipped |',
  )
  console.log('|---|---|---|---|---|---|---|---|---|')

  const row = async (name: string, chunker: Chunker, bytes: number, gzip: number) => {
    const report = await evaluate(devPath, parserModelPath, { chunker })
    console.log(
      `| ${[
        name,
        pct(report.boundaryPrecision),
        pct(report.boundaryRecall),
        pct(report.boundaryF1),
        pct(report.endToEnd.precision),
        pct(report.endToEnd.recall),
        pct(report.endToEnd.f1),
        bytes.toLocaleString('en-US'),
        gzip.toLocaleString('en-US'),
      ].join(' | ')} |`,
    )
    return report
  }

  await row('rules', chunk, 0, 0)

  const summaries: string[] = []
  for (const ruleFeature of [false, true]) {
    const name = ruleFeature ? 'learned + rule feature' : 'learned'
    const boundaryF1: number[] = []
    const endToEndF1: number[] = []
    const sizes: number[] = []
    for (const seed of SEEDS) {
      const result = trainChunker(train, dev, {
        epochs: CHUNKER_EPOCHS,
        seed,
        surfaceFilter,
        ruleFeature,
      })
      const json = JSON.stringify(result.data)
      const model = new LinearModel(result.data)
      const bytes = Buffer.byteLength(json, 'utf-8')
      const report = await row(
        `${name}, seed ${seed} (epoch ${result.bestEpoch + 1}, prune ${result.pruneThreshold})`,
        (tokens) => chunkWithModel(tokens, model, { ruleFeature }),
        bytes,
        gzipSync(json).length,
      )
      boundaryF1.push(report.boundaryF1)
      endToEndF1.push(report.endToEnd.f1)
      sizes.push(bytes)
    }
    summaries.push(
      `${name} (n=${SEEDS.length}, mean [min-max]): boundary F1 ${meanAndRange(boundaryF1)}, ` +
        `end-to-end F1 ${meanAndRange(endToEndF1)}, ` +
        `bytes ${Math.round(sizes.reduce((a, b) => a + b, 0) / sizes.length).toLocaleString('en-US')} ` +
        `[${Math.min(...sizes).toLocaleString('en-US')}-${Math.max(...sizes).toLocaleString('en-US')}]`,
    )
  }
  console.log(`\n${summaries.join('\n')}`)
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
}
