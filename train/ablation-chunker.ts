import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { ALL_RULES, type ChunkRules, chunkWithRules, NO_RULES } from '../src/chunker.js'
import { evaluate } from './evaluate.js'

/**
 * Effect of each chunker rule on GSD dev: each rule alone, the rules added one at a time in
 * the order below, and all rules but one. The parser model is the same for every row, so the
 * numbers are deterministic.
 */
const ORDER: Array<keyof ChunkRules> = [
  'sahenSuru',
  'nounSuru',
  'asciiPunctuation',
  'openBracket',
  'nounLinker',
  'formalNoun',
  'functionalVerb',
  'verbalFormalNoun',
]

function pct(x: number): string {
  return (x * 100).toFixed(2)
}

async function main(): Promise<void> {
  const root = path.dirname(fileURLToPath(import.meta.url))
  const conlluPath = process.argv[2] ?? path.join(root, 'data', 'ja_gsd-ud-dev.conllu')
  const modelPath = process.argv[3] ?? path.join(path.dirname(root), 'model', 'model.json')

  const rows: Array<{ name: string; rules: ChunkRules }> = [{ name: 'no rules', rules: NO_RULES }]
  for (const rule of ORDER) {
    rows.push({ name: `only ${rule}`, rules: { ...NO_RULES, [rule]: true } })
  }
  let cumulative = NO_RULES
  for (const rule of ORDER) {
    cumulative = { ...cumulative, [rule]: true }
    rows.push({ name: `+ ${rule} (cumulative)`, rules: cumulative })
  }
  for (const rule of ORDER) {
    rows.push({ name: `all but ${rule}`, rules: { ...ALL_RULES, [rule]: false } })
  }

  console.log(
    '| Rules | Boundary P | Boundary R | Boundary F1 | End-to-end P | End-to-end R | End-to-end F1 |',
  )
  console.log('|---|---|---|---|---|---|---|')
  for (const { name, rules } of rows) {
    const report = await evaluate(conlluPath, modelPath, {
      chunker: (tokens) => chunkWithRules(tokens, rules),
    })
    console.log(
      `| ${[
        name,
        pct(report.boundaryPrecision),
        pct(report.boundaryRecall),
        pct(report.boundaryF1),
        pct(report.endToEnd.precision),
        pct(report.endToEnd.recall),
        pct(report.endToEnd.f1),
      ].join(' | ')} |`,
    )
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
