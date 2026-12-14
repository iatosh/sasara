import { appendFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FeatureOptions, SurfaceFilter } from '../src/features.js'
import { decodeHeads } from '../src/inference.js'
import { HashedModel, LinearModel, type ScoringModel } from '../src/model.js'
import { validateParse } from '../src/parser.js'
import type { Bunsetsu } from '../src/types.js'
import { buildFrequencyFilter } from './surface-filter.js'
import {
  computeUAS,
  type DevSet,
  fitPrepared,
  loadAlignedGold,
  type PreparedTraining,
  prepareTraining,
  serializeFit,
  type UpdateRule,
} from './train.js'

/**
 * Ablation for issue #4: next-candidate features, pair features, and feature hashing.
 *
 *   npx tsx train/ablation-features.ts baseline next pairs pairs+next pairs+next+hash18
 *
 * A configuration is a list of parts joined by "+":
 *   next          the next-candidate features
 *   pairs         every pair of first-order features
 *   hash<bits>    train in a 2^bits hashed space, Int8 weights
 *   baseline      nothing (the features of 0.2.0, string-keyed JSON)
 *   pa<C>         passive-aggressive PA-I updates with aggressiveness C (issue #25), e.g. pa0.001, paInf
 *   pa2_<C>       PA-II updates
 *   margin<m>     perceptron updates while y * score < m
 *   epochs<n>     n epochs instead of 20 (the best epoch on dev is kept either way)
 *
 *   posdetail     the POS subcategory of the head and tail tokens of both bunsetsu
 *   collapse<k>   surface forms seen fewer than k times in train share one value, in training
 *                 only (the models up to 0.4.0, issue #20); without it every form is used as it is
 *
 *   npx tsx train/ablation-features.ts pairs+next+posdetail+hash18+pa5e-4+epochs60
 *
 * Every run uses seeds 1, 2, 3 (ABLATION_SEEDS=4,5,6 overrides them). UAS is on
 * gold bunsetsu boundaries, decoded the way `npm run bench` decodes (the written model and
 * nothing else). Choices are made on GSD dev; test and PUD are
 * printed for the record only. Set ABLATION_OUT to append one JSON line per configuration.
 * The dropped parts of the experiment (between, lexical, conjunctions, candidate ranking)
 * are on branch issue-4-dropped-experiments.
 */
const SEEDS = process.env.ABLATION_SEEDS?.split(",").map(Number) ?? [1, 2, 3]
const EPOCHS = 20

type Surface =
  | { kind: 'raw' }
  | { kind: 'collapse'; k: number }

interface Config {
  name: string
  features: FeatureOptions
  hashBits?: number
  surface: Surface
  update?: UpdateRule
  epochs?: number
}

const NUMBER = '(?:Inf|\\d+(?:\\.\\d+)?(?:e-?\\d+)?)'
const toNumber = (text: string): number =>
  text === 'Inf' ? Number.POSITIVE_INFINITY : Number(text)

export function parseConfig(name: string): Config {
  const features: FeatureOptions = {}
  let hashBits: number | undefined
  let surface: Surface = { kind: 'raw' }
  let update: UpdateRule | undefined
  let epochs: number | undefined
  for (const part of name.split('+')) {
    if (part === 'baseline') continue
    else if (part === 'next') features.nextCandidate = true
    else if (part === 'pairs') features.allPairs = true
    else if (part === 'posdetail') features.posDetail = true
    else if (/^hash\d+$/.test(part)) hashBits = Number(part.slice(4))
    else if (/^collapse\d+$/.test(part)) surface = { kind: 'collapse', k: Number(part.slice(8)) }
    else if (/^epochs\d+$/.test(part)) epochs = Number(part.slice(6))
    else if (new RegExp(`^pa2_${NUMBER}$`).test(part))
      update = { kind: 'pa2', c: toNumber(part.slice(4)) }
    else if (new RegExp(`^pa${NUMBER}$`).test(part))
      update = { kind: 'pa1', c: toNumber(part.slice(2)) }
    else if (new RegExp(`^margin${NUMBER}$`).test(part))
      update = { kind: 'margin-perceptron', margin: toNumber(part.slice(6)) }
    else throw new Error(`unknown configuration part "${part}" in "${name}"`)
  }
  return { name, features, hashBits, surface, update, epochs }
}

function uasOf(model: ScoringModel, set: DevSet): number {
  return computeUAS(
    set.bunsetsu.map((b) => decodeHeads(b, model)),
    set.goldHeads,
  )
}

function allValid(model: ScoringModel, set: DevSet): boolean {
  return set.bunsetsu.every((b) => {
    const heads = decodeHeads(b, model)
    return validateParse(b.map((x, i) => ({ ...x, head: heads[i] ?? null })))
  })
}

async function loadSet(file: string): Promise<DevSet> {
  const bunsetsu: Bunsetsu[][] = await loadAlignedGold(file)
  return { bunsetsu, goldHeads: bunsetsu.map((s) => s.map((b) => b.head)) }
}

function stat(values: readonly number[], digits = 2): string {
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  const pct = (v: number): string => (v * 100).toFixed(digits)
  return `${pct(mean)} [${pct(Math.min(...values))}–${pct(Math.max(...values))}]`
}

async function main(): Promise<void> {
  const root = path.dirname(fileURLToPath(import.meta.url))
  const dataDir = path.join(root, 'data')
  const names = process.argv.slice(2)
  if (names.length === 0) throw new Error('give at least one configuration, e.g. "baseline"')
  const configs = names.map(parseConfig)

  const trainGold = await loadAlignedGold(path.join(dataDir, 'ja_gsd-ud-train.conllu'))
  const dev = await loadSet(path.join(dataDir, 'ja_gsd-ud-dev.conllu'))
  const test = await loadSet(path.join(dataDir, 'ja_gsd-ud-test.conllu'))
  const pud = await loadSet(path.join(dataDir, 'ja_pud-ud-test.conllu'))

  console.log(
    '| Configuration | GSD dev UAS, mean [range] | GSD test UAS | PUD UAS | Non-zero weights | Model bytes | Features per decision |',
  )
  console.log('|---|---|---|---|---|---|---|')

  const preparedByKey = new Map<string, PreparedTraining>()

  for (const config of configs) {
    const started = Date.now()
    const { surface } = config
    const key = JSON.stringify([config.features, config.hashBits, surface])
    const shared =
      preparedByKey.get(key) ??
      prepareTraining(trainGold, {
        epochs: EPOCHS,
        surfaceFilter:
          surface.kind === 'collapse' ? buildFrequencyFilter(trainGold, surface.k) : undefined,
        features: config.features,
        hashBits: config.hashBits,
      })
    preparedByKey.set(key, shared)
    const prepared: PreparedTraining = {
      ...shared,
      options: { ...shared.options, epochs: config.epochs ?? EPOCHS, update: config.update },
    }
    const runs: Array<{
      seed: number
      dev: number
      test: number
      pud: number
      weights: number
      bytes: number
      valid: boolean
      epoch: number
      devBeforeStorage: number
      devAfterStorage: number
    }> = []
    for (const seed of SEEDS) {
      const fit = fitPrepared(prepared, dev, seed)
      const model: ScoringModel = fit.hashed
        ? new HashedModel(fit.hashed)
        : new LinearModel(fit.linear!)
      runs.push({
        seed,
        dev: uasOf(model, dev),
        test: uasOf(model, test),
        pud: uasOf(model, pud),
        weights: fit.nonZeroWeights,
        bytes: serializeFit(fit).length,
        valid: allValid(model, dev),
        epoch: fit.bestEpoch,
        devBeforeStorage: fit.bestDevUAS,
        devAfterStorage: fit.prunedDevUAS,
      })
      const r = runs[runs.length - 1]!
      console.error(
        `${config.name} seed=${seed}: dev=${(r.dev * 100).toFixed(2)} test=${(r.test * 100).toFixed(2)} ` +
          `pud=${(r.pud * 100).toFixed(2)} weights=${r.weights} bytes=${r.bytes} epoch=${r.epoch} valid=${r.valid} ` +
          `dev(before/after quantization or pruning)=` +
          `${(r.devBeforeStorage * 100).toFixed(2)}/${(r.devAfterStorage * 100).toFixed(2)}`,
      )
    }
    const mean = (pick: (r: (typeof runs)[number]) => number): number =>
      runs.reduce((a, r) => a + pick(r), 0) / runs.length
    console.log(
      `| ${config.name} | ${stat(runs.map((r) => r.dev))} | ${stat(runs.map((r) => r.test))} | ` +
        `${stat(runs.map((r) => r.pud))} | ${Math.round(mean((r) => r.weights)).toLocaleString('en-US')} | ` +
        `${Math.round(mean((r) => r.bytes)).toLocaleString('en-US')} | ${prepared.featuresPerDecision.toFixed(0)} |`,
    )
    if (process.env.ABLATION_OUT) {
      await appendFile(
        process.env.ABLATION_OUT,
        `${JSON.stringify({ config: config.name, seconds: (Date.now() - started) / 1000, featuresPerDecision: prepared.featuresPerDecision, runs })}\n`,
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
