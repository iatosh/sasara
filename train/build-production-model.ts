import { readFile, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import type { LinearModelData } from '../src/model.js'
import { LinearModel } from '../src/model.js'
import { fitPlatt } from './calibration.js'
import { collectArcSamples } from './collect-arc-samples.js'
import { evaluate } from './evaluate.js'
import { buildFrequencyFilter } from './surface-filter.js'
import { loadAlignedGold, train } from './train.js'
import {
  buildBoundarySurfaceFilter,
  CHUNKER_EPOCHS,
  CHUNKER_SURFACE_THRESHOLD_K,
  loadAligned,
  trainChunker,
} from './train-chunker.js'

/**
 * Production retrain, order matters (per T8 spec):
 *   1. train with the k=3 surface-frequency threshold (T5/T6 finding: no measurable
 *      accuracy cost, ~47% smaller model) and a fixed, documented seed
 *   2. fit Platt calibration on *that* trained model's dev-set arc outputs
 *   3. bake the fitted (a, b) into the same model.json as `calibration`
 *   4. train the boundary classifier (train/train-chunker.ts) with the same seed and bake its
 *      weights into the same model.json as `chunker`. The parser is trained on gold boundaries,
 *      so steps 1 to 3 do not depend on the chunker.
 */
const SEED = 1
const SURFACE_THRESHOLD_K = 3

async function main(): Promise<void> {
  const root = path.dirname(fileURLToPath(import.meta.url))
  const dataDir = path.join(root, 'data')
  const modelOutPath = path.join(path.dirname(root), 'model', 'model.json')
  const testPath = path.join(dataDir, 'ja_gsd-ud-test.conllu')
  const pudPath = path.join(dataDir, 'ja_pud-ud-test.conllu')
  const devPath = path.join(dataDir, 'ja_gsd-ud-dev.conllu')

  const trainGold = await loadAlignedGold(path.join(dataDir, 'ja_gsd-ud-train.conllu'))
  const surfaceFilter = buildFrequencyFilter(trainGold, SURFACE_THRESHOLD_K)

  console.log(`training: k=${SURFACE_THRESHOLD_K} surface threshold, seed=${SEED}`)
  const trainReport = await train(dataDir, modelOutPath, { epochs: 20, surfaceFilter, seed: SEED })

  const model = await LinearModel.load(modelOutPath)
  const devSamples = await collectArcSamples(devPath, model)
  const calibration = fitPlatt(
    devSamples.map((s) => s.absScore),
    devSamples.map((s) => s.correct),
  )

  const raw = await readFile(modelOutPath, 'utf-8')
  const data = JSON.parse(raw) as LinearModelData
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
  console.log(`seed: ${SEED}, surface threshold: k=${SURFACE_THRESHOLD_K}`)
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
