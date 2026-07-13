import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LinearModel } from '../src/model.js'
import { brierScore, fitPlatt, plattProbability, reliabilityBins } from './calibration.js'
import { collectArcSamples } from './collect-arc-samples.js'

function report(label: string, samples: readonly { absScore: number; correct: boolean }[]): void {
  const cal = fitPlatt(
    samples.map((s) => s.absScore),
    samples.map((s) => s.correct),
  )
  const probs = samples.map((s) => plattProbability(cal, s.absScore))
  const correct = samples.map((s) => s.correct)
  const brier = brierScore(probs, correct)

  console.log(`\n${label} (n=${samples.length}): a=${cal.a.toFixed(5)} b=${cal.b.toFixed(5)} Brier=${brier.toFixed(4)}`)
  console.log('  bin           n     mean predicted   actual correct rate')
  for (const bin of reliabilityBins(probs, correct, 10)) {
    if (bin.count === 0) continue
    console.log(
      `  [${bin.lo.toFixed(1)}, ${bin.hi.toFixed(1)})   ${String(bin.count).padStart(4)}   ` +
        `${(bin.meanPredicted * 100).toFixed(1).padStart(6)}%          ${(bin.actualRate * 100).toFixed(1).padStart(6)}%`,
    )
  }
}

async function main(): Promise<void> {
  const root = path.dirname(fileURLToPath(import.meta.url))
  const dataDir = path.join(root, 'data')
  const modelPath = process.argv[2] ?? path.join(path.dirname(root), 'model', 'model.json')
  const devPath = path.join(dataDir, 'ja_gsd-ud-dev.conllu')

  const model = await LinearModel.load(modelPath)
  const all = await collectArcSamples(devPath, model)
  const nonForced = all.filter((s) => !s.forced)
  const forced = all.filter((s) => s.forced)

  console.log('Platt calibration fit on dev set arcs (|score| -> P(correct)):')
  report('all arcs (forced + non-forced, fit target)', all)
  report('non-forced only (for comparison)', nonForced)
  report('forced only (for comparison)', forced)
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
