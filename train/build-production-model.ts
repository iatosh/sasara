import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { LinearModelData } from '../src/model.js'
import { LinearModel } from '../src/model.js'
import { fitPlatt } from './calibration.js'
import { collectArcSamples } from './collect-arc-samples.js'
import { formatGoldCorpusStats, loadGoldCorpus } from './corpus.js'
import { evaluate } from './evaluate.js'
import { buildFrequencyFilter } from './surface-filter.js'
import { loadAlignedGold, train } from './train.js'

/**
 * Production retrain, order matters (per T8 spec):
 *   1. train with the k=3 surface-frequency threshold (T5/T6 finding: no measurable
 *      accuracy cost, ~47% smaller model) and a fixed, documented seed
 *   2. fit Platt calibration on *that* trained model's dev-set arc outputs
 *   3. bake the fitted (a, b) into the same model.json as `calibration`
 */
const SEED = 1
const SURFACE_THRESHOLD_K = 3
/**
 * The shipped model stays under 1 MB. Platt calibration adds under 100 bytes after pruning, so
 * the budget for the pruned weights leaves that much room.
 */
const MAX_MODEL_BYTES = 1_000_000 - 100

async function main(): Promise<void> {
  const root = path.dirname(fileURLToPath(import.meta.url))
  const dataDir = path.join(root, 'data')
  const modelOutPath = path.join(path.dirname(root), 'model', 'model.json')
  const testPath = path.join(dataDir, 'ja_gsd-ud-test.conllu')
  const pudPath = path.join(dataDir, 'ja_pud-ud-test.conllu')
  const devPath = path.join(dataDir, 'ja_gsd-ud-dev.conllu')

  const trainPath = path.join(dataDir, 'ja_gsd-ud-train.conllu')

  const trainGold = await loadAlignedGold(trainPath)
  const surfaceFilter = buildFrequencyFilter(trainGold, SURFACE_THRESHOLD_K)

  console.log(`training: k=${SURFACE_THRESHOLD_K} surface threshold, seed=${SEED}`)
  const trainReport = await train(dataDir, modelOutPath, {
    epochs: 20,
    surfaceFilter,
    seed: SEED,
    maxModelBytes: MAX_MODEL_BYTES,
  })

  // train() already converted GSD train and dev; only test and PUD are loaded here.
  console.log('gold conversion (coordination rewritten, misaligned bunsetsu merged):')
  if (trainReport.trainGoldStats) {
    console.log(`  ${formatGoldCorpusStats('GSD train', trainReport.trainGoldStats)}`)
  }
  console.log(`  ${formatGoldCorpusStats('GSD dev', trainReport.devGoldStats)}`)
  for (const [name, file] of [
    ['GSD test', testPath],
    ['PUD', pudPath],
  ] as const) {
    console.log(`  ${formatGoldCorpusStats(name, (await loadGoldCorpus(file)).stats)}`)
  }

  const model = await LinearModel.load(modelOutPath)
  const devSamples = await collectArcSamples(devPath, model)
  const calibration = fitPlatt(
    devSamples.map((s) => s.absScore),
    devSamples.map((s) => s.correct),
  )

  const raw = await readFile(modelOutPath, 'utf-8')
  const data = JSON.parse(raw) as LinearModelData
  data.calibration = calibration
  await writeFile(modelOutPath, JSON.stringify(data), 'utf-8')

  const testReport = await evaluate(testPath, modelOutPath)
  const pudReport = await evaluate(pudPath, modelOutPath)
  const finalBytes = Buffer.byteLength(await readFile(modelOutPath, 'utf-8'), 'utf-8')

  console.log(`\nwrote ${modelOutPath}`)
  console.log(
    `trained on ${trainReport.trainSentences} sentences ` +
      `(${trainReport.trainOracleDiscard.total} more dropped by the oracle check)`,
  )
  console.log(`seed: ${SEED}, surface threshold: k=${SURFACE_THRESHOLD_K}`)
  console.log(
    `best epoch: ${trainReport.bestEpoch} (dev UAS ${(trainReport.bestDevUAS * 100).toFixed(2)}%), ` +
      `prune threshold: ${trainReport.pruneThreshold} (budget ${MAX_MODEL_BYTES} bytes)`,
  )
  console.log(`calibration: a=${calibration.a.toFixed(5)} b=${calibration.b.toFixed(5)}`)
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
