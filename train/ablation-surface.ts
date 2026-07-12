import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { evaluate } from './evaluate.js'
import { buildFrequencyFilter, noSurfaceFeatures } from './surface-filter.js'
import { loadAlignedGold, train } from './train.js'
import type { SurfaceFilter } from '../src/features.js'

interface Config {
  name: string
  surfaceFilter?: SurfaceFilter
}

async function main(): Promise<void> {
  const root = path.dirname(fileURLToPath(import.meta.url))
  const dataDir = path.join(root, 'data')
  const testPath = path.join(dataDir, 'ja_gsd-ud-test.conllu')
  const pudPath = path.join(dataDir, 'ja_pud-ud-test.conllu')

  const trainGold = await loadAlignedGold(path.join(dataDir, 'ja_gsd-ud-train.conllu'))

  const configs: Config[] = [
    { name: 'surface (baseline, unthresholded)' },
    { name: 'no surface features', surfaceFilter: noSurfaceFeatures },
    { name: 'surface threshold k=2', surfaceFilter: buildFrequencyFilter(trainGold, 2) },
    { name: 'surface threshold k=3', surfaceFilter: buildFrequencyFilter(trainGold, 3) },
    { name: 'surface threshold k=5', surfaceFilter: buildFrequencyFilter(trainGold, 5) },
  ]

  const tmpDir = await mkdtemp(path.join(tmpdir(), 'sasara-ablation-'))
  try {
    console.log(
      'config'.padEnd(32),
      'dev UAS'.padEnd(10),
      'test UAS'.padEnd(10),
      'PUD UAS'.padEnd(10),
      'model bytes',
    )
    for (const config of configs) {
      const modelOutPath = path.join(tmpDir, `${config.name.replace(/[^\w]+/g, '_')}.json`)
      const report = await train(dataDir, modelOutPath, { epochs: 20, surfaceFilter: config.surfaceFilter })
      const testReport = await evaluate(testPath, modelOutPath)
      const pudReport = await evaluate(pudPath, modelOutPath)
      console.log(
        config.name.padEnd(32),
        `${(report.prunedDevUAS * 100).toFixed(2)}%`.padEnd(10),
        `${(testReport.modelUAS * 100).toFixed(2)}%`.padEnd(10),
        `${(pudReport.modelUAS * 100).toFixed(2)}%`.padEnd(10),
        report.modelBytes,
      )
    }
  } finally {
    await rm(tmpDir, { recursive: true, force: true })
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
