import { readFile } from 'node:fs/promises'
import os from 'node:os'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { gzipSync } from 'node:zlib'
import { evaluate } from './evaluate.js'

interface PRF {
  precision: number
  recall: number
  f1: number
}

export interface BenchDataset {
  name: string
  file: string
  /** Sentences used for every score: the ones the gold conversion keeps (train/corpus.ts). */
  sentences: number
  /** Sentences in the file. */
  totalSentences: number
  /** Head accuracy on gold bunsetsu boundaries, root excluded. */
  uas: number
  boundary: PRF
  /** Automatic chunking followed by parsing, scored on the same sentences. */
  endToEnd: PRF & { sentences: number }
}

export interface BenchResult {
  datasets: BenchDataset[]
  model: { bytes: number; gzipBytes: number }
  /** Sentences per second. Comparable only between runs on the same machine. */
  speed: { dataset: string; runs: number; parseOnly: number; endToEnd: number }
  environment: { node: string; cpu: string }
}

const DATASETS = [
  { name: 'GSD dev', file: 'ja_gsd-ud-dev.conllu' },
  { name: 'GSD test', file: 'ja_gsd-ud-test.conllu' },
  { name: 'PUD', file: 'ja_pud-ud-test.conllu' },
] as const

const SPEED_DATASET = 'GSD test'
const SPEED_RUNS = 10

export async function runBench(modelPath: string, dataDir: string): Promise<BenchResult> {
  const datasets: BenchDataset[] = []
  let speed: BenchResult['speed'] | undefined

  for (const { name, file } of DATASETS) {
    const measureSpeed = name === SPEED_DATASET
    const report = await evaluate(path.join(dataDir, file), modelPath, {
      speedRuns: measureSpeed ? SPEED_RUNS : 0,
    })
    datasets.push({
      name,
      file,
      sentences: report.sentences,
      totalSentences: report.totalSentences,
      uas: report.modelUAS,
      boundary: {
        precision: report.boundaryPrecision,
        recall: report.boundaryRecall,
        f1: report.boundaryF1,
      },
      endToEnd: report.endToEnd,
    })
    if (report.speed) {
      speed = {
        dataset: name,
        runs: report.speed.parseOnly.runs,
        parseOnly: report.speed.parseOnly.sentencesPerSecond,
        endToEnd: report.speed.endToEnd.sentencesPerSecond,
      }
    }
  }
  if (speed === undefined) throw new Error('speed was not measured')

  const modelBytes = await readFile(modelPath)
  return {
    datasets,
    model: { bytes: modelBytes.length, gzipBytes: gzipSync(modelBytes).length },
    speed,
    environment: { node: process.version, cpu: os.cpus()[0]?.model ?? 'unknown' },
  }
}

/** Formats a difference with an explicit sign; a difference that rounds to zero prints as ±. */
function signed(delta: number, digits: number, suffix = ''): string {
  const magnitude = Math.abs(delta).toLocaleString('en-US', {
    minimumFractionDigits: digits,
    maximumFractionDigits: digits,
  })
  const isZero = Number(Math.abs(delta).toFixed(digits)) === 0
  const sign = isZero ? '±' : delta > 0 ? '+' : '-'
  return ` (${sign}${magnitude}${suffix})`
}

function percentCell(value: number, base: number | undefined): string {
  const diff = base === undefined ? '' : signed((value - base) * 100, 2)
  return `${(value * 100).toFixed(2)}${diff}`
}

function bytesCell(value: number, base: number | undefined): string {
  const diff = base === undefined ? '' : signed(value - base, 0)
  return `${value.toLocaleString('en-US')} B${diff}`
}

function speedCell(value: number, base: number | undefined): string {
  const diff = base === undefined ? '' : signed((value / base - 1) * 100, 1, '%')
  return `${Math.round(value).toLocaleString('en-US')} sent/s${diff}`
}

function describeEnvironment(env: BenchResult['environment']): string {
  return `${env.cpu}, Node.js ${env.node}`
}

/**
 * Markdown tables for a pull request or an issue. With a baseline, each cell also shows the
 * signed difference from it: points for accuracy, bytes for size, percent for speed.
 */
export function formatMarkdown(result: BenchResult, baseline?: BenchResult): string {
  const lines: string[] = [
    '| Dataset | Sentences (used / in file) | UAS | Boundary P | Boundary R | Boundary F1 | End-to-end P | End-to-end R | End-to-end F1 |',
    '|---|---|---|---|---|---|---|---|---|',
  ]
  for (const d of result.datasets) {
    const b = baseline?.datasets.find((x) => x.name === d.name)
    lines.push(
      `| ${[
        d.name,
        `${d.sentences} / ${d.totalSentences}`,
        percentCell(d.uas, b?.uas),
        percentCell(d.boundary.precision, b?.boundary.precision),
        percentCell(d.boundary.recall, b?.boundary.recall),
        percentCell(d.boundary.f1, b?.boundary.f1),
        percentCell(d.endToEnd.precision, b?.endToEnd.precision),
        percentCell(d.endToEnd.recall, b?.endToEnd.recall),
        percentCell(d.endToEnd.f1, b?.endToEnd.f1),
      ].join(' | ')} |`,
    )
  }

  // Speed depends on the machine, so its difference is shown only against the same CPU.
  const sameMachine = baseline !== undefined && baseline.environment.cpu === result.environment.cpu
  const speedBase = sameMachine ? baseline.speed : undefined
  lines.push(
    '',
    '| Model size | Gzipped | Parse only | End to end |',
    '|---|---|---|---|',
    `| ${[
      bytesCell(result.model.bytes, baseline?.model.bytes),
      bytesCell(result.model.gzipBytes, baseline?.model.gzipBytes),
      speedCell(result.speed.parseOnly, speedBase?.parseOnly),
      speedCell(result.speed.endToEnd, speedBase?.endToEnd),
    ].join(' | ')} |`,
    '',
    `Speed is the mean of ${result.speed.runs} runs on ${result.speed.dataset}. Machine: ${describeEnvironment(result.environment)}.`,
  )
  if (baseline !== undefined) {
    lines.push(
      '',
      `Differences are from a baseline measured on ${describeEnvironment(baseline.environment)}: ` +
        'points for accuracy, bytes for size, percent for speed.' +
        (sameMachine ? '' : ' Speed differences are left out because the machine differs.'),
    )
  }
  return lines.join('\n')
}

async function main(): Promise<void> {
  const { values } = parseArgs({
    options: {
      json: { type: 'boolean', default: false },
      compare: { type: 'string' },
      model: { type: 'string' },
    },
  })

  const trainDir = path.dirname(fileURLToPath(import.meta.url))
  const modelPath = values.model
    ? path.resolve(values.model)
    : path.join(path.dirname(trainDir), 'model', 'model.json')
  const baseline = values.compare
    ? (JSON.parse(await readFile(values.compare, 'utf-8')) as BenchResult)
    : undefined

  const result = await runBench(modelPath, path.join(trainDir, 'data'))

  console.log(values.json ? JSON.stringify(result, null, 2) : formatMarkdown(result, baseline))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
}
