import { mkdtemp, readFile, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { alignAll } from './align.js'
import { buildFrequencyFilter } from './surface-filter.js'
import { evaluate } from './evaluate.js'
import { parseConlluGold } from './gold.js'
import { alignedToBunsetsu, loadAlignedGold, train } from './train.js'
import type { Bunsetsu } from '../src/types.js'

const SEEDS = [1, 2, 3]
const SURFACE_THRESHOLD_K = 3

interface Config {
  name: string
  trainGold: Bunsetsu[][]
}

interface Run {
  testUAS: number
  bytes: number
}

function summarize(runs: readonly Run[], pick: (r: Run) => number): string {
  const values = runs.map(pick)
  const mean = values.reduce((a, b) => a + b, 0) / values.length
  const min = Math.min(...values)
  const max = Math.max(...values)
  return `${(mean * 100).toFixed(2)}% [${(min * 100).toFixed(2)}-${(max * 100).toFixed(2)}]`
}

async function loadAlignedPudGold(pudPath: string): Promise<Bunsetsu[][]> {
  const source = await readFile(pudPath, 'utf-8')
  const golds = parseConlluGold(source)
  const { sentences } = await alignAll(golds)
  return sentences.map((s) => alignedToBunsetsu(s, 'gold'))
}

async function main(): Promise<void> {
  const root = path.dirname(fileURLToPath(import.meta.url))
  const dataDir = path.join(root, 'data')
  const testPath = path.join(dataDir, 'ja_gsd-ud-test.conllu')
  const pudPath = path.join(dataDir, 'ja_pud-ud-test.conllu')

  const gsdTrainGold = await loadAlignedGold(path.join(dataDir, 'ja_gsd-ud-train.conllu'))
  const pudGold = await loadAlignedPudGold(pudPath)
  console.log(`GSD train: ${gsdTrainGold.length} sentences, PUD (aligned): ${pudGold.length} sentences`)

  const configs: Config[] = [
    { name: 'A: GSD train only (current)', trainGold: gsdTrainGold },
    { name: 'B: GSD train + PUD', trainGold: [...gsdTrainGold, ...pudGold] },
  ]

  const tmpDir = await mkdtemp(path.join(tmpdir(), 'sasara-domain-mix-'))
  try {
    for (const config of configs) {
      const surfaceFilter = buildFrequencyFilter(config.trainGold, SURFACE_THRESHOLD_K)
      const runs: Run[] = []
      for (const seed of SEEDS) {
        const modelOutPath = path.join(
          tmpDir,
          `${config.name.replace(/[^\w]+/g, '_')}_seed${seed}.json`,
        )
        const report = await train(dataDir, modelOutPath, {
          epochs: 20,
          surfaceFilter,
          seed,
          trainGoldOverride: config.trainGold,
        })
        const testReport = await evaluate(testPath, modelOutPath)
        const run: Run = { testUAS: testReport.modelUAS, bytes: report.modelBytes }
        runs.push(run)
        console.log(
          `${config.name} seed=${seed}: GSD test=${(run.testUAS * 100).toFixed(2)}% bytes=${run.bytes}`,
        )
      }
      console.log(
        `\n${config.name} (n=${SEEDS.length}, mean [min-max]): GSD test UAS: ${summarize(runs, (r) => r.testUAS)}`,
      )
      const bytesMean = runs.reduce((a, r) => a + r.bytes, 0) / runs.length
      console.log(
        `  bytes: ${Math.round(bytesMean)} [${Math.min(...runs.map((r) => r.bytes))}-${Math.max(...runs.map((r) => r.bytes))}]\n`,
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
