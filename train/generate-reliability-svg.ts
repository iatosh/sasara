import fs from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { LinearModel } from '../src/model.js'
import { brierScore, fitPlatt, plattProbability, reliabilityBins } from './calibration.js'
import { collectArcSamples } from './collect-arc-samples.js'

const SIZE = 400
const MARGIN = 40
const MARGIN_LEFT = 60
const PLOT = SIZE - MARGIN - MARGIN_LEFT

function toPlotX(fraction: number): number {
  return MARGIN_LEFT + fraction * PLOT
}

function toPlotY(fraction: number): number {
  return SIZE - MARGIN - fraction * PLOT
}

function renderSvg(bins: readonly { count: number; meanPredicted: number; actualRate: number }[]): string {
  const populated = bins.filter((b) => b.count > 0)
  const maxCount = Math.max(...populated.map((b) => b.count))

  const axisLines = [
    `<line x1="${MARGIN_LEFT}" y1="${SIZE - MARGIN}" x2="${SIZE - MARGIN}" y2="${SIZE - MARGIN}" stroke="currentColor" stroke-width="1"/>`,
    `<line x1="${MARGIN_LEFT}" y1="${MARGIN}" x2="${MARGIN_LEFT}" y2="${SIZE - MARGIN}" stroke="currentColor" stroke-width="1"/>`,
  ].join('\n  ')

  const ticks = [0, 0.25, 0.5, 0.75, 1].map((t) => {
    const label = `${Math.round(t * 100)}%`
    return [
      `<text x="${toPlotX(t)}" y="${SIZE - MARGIN + 16}" font-size="10" text-anchor="middle" fill="currentColor">${label}</text>`,
      `<text x="${MARGIN_LEFT - 8}" y="${toPlotY(t) + 3}" font-size="10" text-anchor="end" fill="currentColor">${label}</text>`,
    ].join('\n  ')
  })

  const diagonal = `<line x1="${toPlotX(0)}" y1="${toPlotY(0)}" x2="${toPlotX(1)}" y2="${toPlotY(1)}" stroke="currentColor" stroke-width="1" stroke-dasharray="4 4" opacity="0.4"/>`

  const points = populated
    .map((b) => `${toPlotX(b.meanPredicted)},${toPlotY(b.actualRate)}`)
    .join(' ')
  const polyline = `<polyline points="${points}" fill="none" stroke="#4a86e8" stroke-width="2"/>`

  const dots = populated
    .map((b) => {
      const r = 3 + 5 * (b.count / maxCount)
      return `<circle cx="${toPlotX(b.meanPredicted)}" cy="${toPlotY(b.actualRate)}" r="${r.toFixed(1)}" fill="#4a86e8"/>`
    })
    .join('\n  ')

  return `<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 ${SIZE} ${SIZE}" width="${SIZE}" height="${SIZE}" role="img" aria-label="Reliability diagram: predicted probability vs. observed accuracy">
  <style>text { font-family: sans-serif; }</style>
  ${axisLines}
  ${ticks.join('\n  ')}
  ${diagonal}
  ${polyline}
  ${dots}
  <text x="${(SIZE + MARGIN_LEFT - MARGIN) / 2}" y="${SIZE - 8}" font-size="11" text-anchor="middle" fill="currentColor">predicted probability</text>
  <text x="12" y="${SIZE / 2}" font-size="11" text-anchor="middle" fill="currentColor" transform="rotate(-90 12 ${SIZE / 2})">observed accuracy</text>
</svg>
`
}

async function main(): Promise<void> {
  const root = path.dirname(fileURLToPath(import.meta.url))
  const dataDir = path.join(root, 'data')
  const modelPath = process.argv[2] ?? path.join(path.dirname(root), 'model', 'model.json')
  const devPath = path.join(dataDir, 'ja_gsd-ud-dev.conllu')
  const outPath = process.argv[3] ?? path.join(path.dirname(root), 'docs', 'assets', 'reliability.svg')

  const model = await LinearModel.load(modelPath)
  const samples = await collectArcSamples(devPath, model)

  const cal = fitPlatt(
    samples.map((s) => s.absScore),
    samples.map((s) => s.correct),
  )
  const probs = samples.map((s) => plattProbability(cal, s.absScore))
  const correct = samples.map((s) => s.correct)
  const bins = reliabilityBins(probs, correct, 10)

  await fs.mkdir(path.dirname(outPath), { recursive: true })
  await fs.writeFile(outPath, renderSvg(bins), 'utf8')

  console.log(`Brier score: ${brierScore(probs, correct).toFixed(4)}`)
  console.log(`Wrote ${outPath}`)
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
