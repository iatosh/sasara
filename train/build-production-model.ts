import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { FeatureOptions } from '../src/features.js'
import type { Bunsetsu } from '../src/types.js'
import { loadModelFile, type ModelInput } from '../src/model.js'
import { fitPlatt } from './calibration.js'
import { collectArcSamples } from './collect-arc-samples.js'
import { formatGoldCorpusStats, loadGoldCorpus } from './corpus.js'
import { evaluate } from './evaluate.js'
import { silverChunks } from './silver.js'
import { loadAlignedGold, train, type UpdateRule } from './train.js'
import {
  buildBoundarySurfaceFilter,
  CHUNKER_EPOCHS,
  CHUNKER_SURFACE_THRESHOLD_K,
  loadAligned,
  trainChunker,
} from './train-chunker.js'

const SEED = 1
/**
 * Adopted in issue #4: the next-candidate features and every pair of first-order features,
 * stored in a hashed table of 2^18 Int8 weights (the pairs do not fit in 1 MB otherwise).
 * Adopted with issues #20 and #25: no collapsing of rare surface forms, the POS subcategory
 * features, and passive-aggressive updates, which need more epochs than the perceptron.
 */
const FEATURES: FeatureOptions = { nextCandidate: true, allPairs: true, posDetail: true }
const HASH_BITS = 18
const EPOCHS = 20
const UPDATE = { kind: 'pa1', c: 5e-4 } satisfies UpdateRule
/**
 * Adopted in issue #3: 50,000 Japanese Wikipedia sentences labeled by GiNZA
 * (ja_ginza_electra) are added to GSD train. train/silver/README.md says how the file is made.
 * More sentences did not help this model, and fewer epochs are enough with them.
 */
const SILVER_FILE = path.join('silver', 'w-00.conllu')

async function main(): Promise<void> {
  const root = path.dirname(fileURLToPath(import.meta.url))
  const dataDir = path.join(root, 'data')
  const modelOutPath = path.join(path.dirname(root), 'model', 'model.json')
  const testPath = path.join(dataDir, 'ja_gsd-ud-test.conllu')
  const pudPath = path.join(dataDir, 'ja_pud-ud-test.conllu')
  const devPath = path.join(dataDir, 'ja_gsd-ud-dev.conllu')

  const trainPath = path.join(dataDir, 'ja_gsd-ud-train.conllu')
  const goldTrain = await loadAlignedGold(trainPath)
  const silver: Bunsetsu[][] = []
  let silverRead = 0
  for await (const chunk of silverChunks([path.join(dataDir, SILVER_FILE)])) {
    silverRead += chunk.read
    for (const sentence of chunk.sentences) silver.push(sentence)
  }
  console.log(
    `training data: ${goldTrain.length} GSD train sentences and ${silver.length} silver sentences ` +
      `(${silverRead} in ${SILVER_FILE})`,
  )

  console.log(`training: PA-I C=${UPDATE.c}, up to ${EPOCHS} epochs, seed=${SEED}`)
  const trainReport = await train(dataDir, modelOutPath, {
    trainGoldOverride: [...goldTrain, ...silver],
    epochs: EPOCHS,
    seed: SEED,
    features: FEATURES,
    update: UPDATE,
    hashBits: HASH_BITS,
  })

  console.log('gold conversion (coordination rewritten, misaligned bunsetsu merged):')
  console.log(`  ${formatGoldCorpusStats('GSD dev', trainReport.devGoldStats)}`)
  for (const [name, file] of [
    ['GSD train', trainPath],
    ['GSD test', testPath],
    ['PUD', pudPath],
  ] as const) {
    console.log(`  ${formatGoldCorpusStats(name, (await loadGoldCorpus(file)).stats)}`)
  }

  const model = await loadModelFile(modelOutPath)
  const devSamples = await collectArcSamples(devPath, model)
  const calibration = fitPlatt(
    devSamples.map((s) => s.absScore),
    devSamples.map((s) => s.correct),
  )

  const raw = await readFile(modelOutPath, 'utf-8')
  const data = JSON.parse(raw) as Exclude<ModelInput, Uint8Array>
  data.calibration = calibration

  const chunkerTrain = await loadAligned(path.join(dataDir, 'ja_gsd-ud-train.conllu'))
  const chunkerReport = trainChunker(chunkerTrain, await loadAligned(devPath), {
    epochs: CHUNKER_EPOCHS,
    seed: SEED,
    surfaceFilter: buildBoundarySurfaceFilter(chunkerTrain, CHUNKER_SURFACE_THRESHOLD_K),
  })
  data.chunker = chunkerReport.data
  await writeFile(modelOutPath, JSON.stringify(data), 'utf-8')

  const testReport = await evaluate(testPath, modelOutPath)
  const pudReport = await evaluate(pudPath, modelOutPath)
  const finalBytes = Buffer.byteLength(await readFile(modelOutPath, 'utf-8'), 'utf-8')

  console.log(`\nwrote ${modelOutPath}`)
  console.log(
    `trained on ${trainReport.trainSentences} sentences ` +
      `(${trainReport.trainOracleDiscard.total} more dropped by the oracle check)`,
  )
  console.log(`seed: ${SEED}`)
  console.log(
    `best epoch: ${trainReport.bestEpoch} (dev UAS ${(trainReport.bestDevUAS * 100).toFixed(2)}%), ` +
      `prune threshold: ${trainReport.pruneThreshold}`,
  )
  console.log(`calibration: a=${calibration.a.toFixed(5)} b=${calibration.b.toFixed(5)}`)
  console.log(
    `chunker: epoch ${chunkerReport.bestEpoch + 1}, prune ${chunkerReport.pruneThreshold}, ` +
      `${Buffer.byteLength(JSON.stringify(chunkerReport.data), 'utf-8')} bytes, ` +
      `dev boundary F1 before pruning ${(chunkerReport.bestDevF1 * 100).toFixed(2)}%`,
  )
  console.log(`model.json bytes: ${finalBytes}`)
  console.log(`GSD dev UAS (pruned): ${(trainReport.prunedDevUAS * 100).toFixed(2)}%`)
  console.log(`GSD test UAS: ${(testReport.modelUAS * 100).toFixed(2)}%`)
  console.log(`PUD UAS: ${(pudReport.modelUAS * 100).toFixed(2)}%`)
  console.log(
    `GSD test bunsetsu boundary F1: ${(testReport.boundaryF1 * 100).toFixed(2)}% ` +
      `(P=${(testReport.boundaryPrecision * 100).toFixed(2)}% R=${(testReport.boundaryRecall * 100).toFixed(2)}%)`,
  )
  console.log(
    `PUD bunsetsu boundary F1: ${(pudReport.boundaryF1 * 100).toFixed(2)}% ` +
      `(P=${(pudReport.boundaryPrecision * 100).toFixed(2)}% R=${(pudReport.boundaryRecall * 100).toFixed(2)}%)`,
  )
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
