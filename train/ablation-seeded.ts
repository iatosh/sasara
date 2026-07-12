import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { evaluate } from './evaluate.js'
import { buildFrequencyFilter } from './surface-filter.js'
import { loadAlignedGold, train } from './train.js'
import type { SurfaceFilter } from '../src/features.js'

const SEEDS = [1, 2, 3]

interface Config {
  name: string
  surfaceFilter?: SurfaceFilter
}

interface Run {
  devUAS: number
  testUAS: number
  pudUAS: number
  bytes: number
}

function summarize(runs: readonly Run[], pick: (r: Run) => number): string {
  const values = runs.map(pick)
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  const min = Math.min(...values)
  const max = Math.max(...values)
  return `${(mean * 100).toFixed(2)}% [${(min * 100).toFixed(2)}-${(max * 100).toFixed(2)}]`
}

async function main(): Promise<void> {
  const root = path.dirname(fileURLToPath(import.meta.url))
  const dataDir = path.join(root, 'data')
  const testPath = path.join(dataDir, 'ja_gsd-ud-test.conllu')
  const pudPath = path.join(dataDir, 'ja_pud-ud-test.conllu')

  const trainGold = await loadAlignedGold(path.join(dataDir, 'ja_gsd-ud-train.conllu'))

  const configs: Config[] = [
    { name: 'surface (baseline, unthresholded)' },
    { name: 'surface threshold k=3', surfaceFilter: buildFrequencyFilter(trainGold, 3) },
  ]

  const tmpDir = await mkdtemp(path.join(tmpdir(), 'sasara-ablation-seeded-'))
  try {
    for (const config of configs) {
      const runs: Run[] = []
      for (const seed of SEEDS) {
        const modelOutPath = path.join(
          tmpDir,
          `${config.name.replace(/[^\w]+/g, '_')}_seed${seed}.json`,
        )
        const report = await train(dataDir, modelOutPath, {
          epochs: 20,
          surfaceFilter: config.surfaceFilter,
          seed,
        })
        const testReport = await evaluate(testPath, modelOutPath)
        const pudReport = await evaluate(pudPath, modelOutPath)
        const run: Run = {
          devUAS: report.prunedDevUAS,
          testUAS: testReport.modelUAS,
          pudUAS: pudReport.modelUAS,
          bytes: report.modelBytes,
        }
        runs.push(run)
        console.log(
          `${config.name} seed=${seed}: dev=${(run.devUAS * 100).toFixed(2)}% ` +
            `test=${(run.testUAS * 100).toFixed(2)}% pud=${(run.pudUAS * 100).toFixed(2)}% ` +
            `bytes=${run.bytes}`,
        )
      }

      console.log(`\n${config.name} (n=${SEEDS.length}, mean [min-max]):`)
      console.log(`  dev UAS:  ${summarize(runs, (r) => r.devUAS)}`)
      console.log(`  test UAS: ${summarize(runs, (r) => r.testUAS)}`)
      console.log(`  PUD UAS:  ${summarize(runs, (r) => r.pudUAS)}`)
      const bytesMean = runs.reduce((a, r) => a + r.bytes, 0) / runs.length
      console.log(
        `  bytes:    ${Math.round(bytesMean)} [${Math.min(...runs.map((r) => r.bytes))}-${Math.max(...runs.map((r) => r.bytes))}]\n`,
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
