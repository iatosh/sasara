/**
 * Train on GSD train plus silver data: sentences labeled by a stronger parser, in the same
 * CoNLL-U form as gold. GSD dev stays the judge of the epoch and of the quantization.
 *
 *   npx tsx train/train-silver.ts <out.model> <silver sentences> <silver.conllu>... [options]
 *
 * Options: epochs=<n> (default 20), seed=<n> (default 1), gold=<times GSD train is repeated,
 * default 1; 0 trains on silver alone>, hash=<bits> (default 18).
 */
import { writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FeatureOptions } from '../src/features.js'
import { loadModelFile } from '../src/model.js'
import { evaluate, modelChunker } from './evaluate.js'
import { silverChunks } from './silver.js'
import {
  fitPrepared,
  loadAlignedGold,
  loadDevSet,
  prepareTraining,
  serializeFit,
  type PreparedTraining,
  type TrainOptions,
  type UpdateRule,
} from './train.js'

const FEATURES: FeatureOptions = { nextCandidate: true, allPairs: true, posDetail: true }
const UPDATE = { kind: 'pa1', c: 5e-4 } satisfies UpdateRule
function append(into: PreparedTraining, part: PreparedTraining): void {
  const before = into.binary.reduce((n, s) => n + s.length, 0)
  const added = part.binary.reduce((n, s) => n + s.length, 0)
  if (before + added > 0) {
    into.featuresPerDecision =
      (into.featuresPerDecision * before + part.featuresPerDecision * added) / (before + added)
  }
  for (const s of part.binary) into.binary.push(s)
  into.trainSentences = into.binary.length
  into.trainOracleDiscard.total += part.trainOracleDiscard.total
  into.trainOracleDiscard.nonProjective += part.trainOracleDiscard.nonProjective
  into.trainOracleDiscard.unexplained += part.trainOracleDiscard.unexplained
}

async function main(): Promise<void> {
  const [out, countArg, ...rest] = process.argv.slice(2)
  if (out === undefined || countArg === undefined) {
    throw new Error('usage: train-silver.ts <out.model> <silver sentences> <silver.conllu>...')
  }
  const files = rest.filter((a) => !a.includes('='))
  const option = (name: string, fallback: number): number => {
    const found = rest.find((a) => a.startsWith(`${name}=`))
    return found === undefined ? fallback : Number(found.slice(name.length + 1))
  }
  const wanted = Number(countArg)
  const options: TrainOptions = {
    epochs: option('epochs', 20),
    seed: option('seed', 1),
    features: FEATURES,
    update: UPDATE,
    hashBits: option('hash', 18),
  }
  const goldRepeats = option('gold', 1)
  const dataDir = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data')

  const prepared = prepareTraining([], options)
  const gold = prepareTraining(
    await loadAlignedGold(path.join(dataDir, 'ja_gsd-ud-train.conllu')),
    options,
  )
  for (let i = 0; i < goldRepeats; i++) append(prepared, gold)
  const goldSentences = gold.trainSentences

  let read = 0
  let used = 0
  for await (const chunk of silverChunks(files)) {
    read += chunk.read
    const part = prepareTraining(chunk.sentences.slice(0, wanted - used), options)
    append(prepared, part)
    used += part.trainSentences
    if (used >= wanted) break
  }
  console.log(
    `gold ${goldSentences} x${goldRepeats}, silver ${used} used of ${read} read, ` +
      `${prepared.binary.reduce((n, s) => n + s.length, 0)} decisions`,
  )

  const started = Date.now()
  const fit = fitPrepared(prepared, await loadDevSet(dataDir), options.seed)
  const bytes = serializeFit(fit, 'binary')
  await writeFile(out, bytes)
  console.log(
    `best epoch ${fit.bestEpoch + 1}/${options.epochs}, dev UAS ${(fit.prunedDevUAS * 100).toFixed(2)} ` +
      `(before quantization ${(fit.bestDevUAS * 100).toFixed(2)}), ${bytes.length} bytes, ` +
      `${((Date.now() - started) / 1000).toFixed(0)} s`,
  )

  // The written file has no chunker; end-to-end scores use the shipped model's.
  const chunker = modelChunker(
    await loadModelFile(path.join(path.dirname(dataDir), '..', 'model', 'model.json')),
  )
  const pct = (x: number): string => (x * 100).toFixed(2)
  for (const [name, file] of [
    ['GSD dev', 'ja_gsd-ud-dev.conllu'],
    ['GSD test', 'ja_gsd-ud-test.conllu'],
    ['PUD', 'ja_pud-ud-test.conllu'],
  ] as const) {
    const report = await evaluate(path.join(dataDir, file), out, { chunker })
    console.log(`${name}: UAS ${pct(report.modelUAS)}, end-to-end F1 ${pct(report.endToEnd.f1)}`)
  }
}

await main()
