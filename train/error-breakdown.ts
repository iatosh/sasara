import { readFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'
import { parseArgs } from 'node:util'
import { chunk } from '../src/chunker.js'
import { headToken, tailToken } from '../src/features.js'
import { parseWithModel, type Confidence } from '../src/inference.js'
import { LinearModel } from '../src/model.js'
import type { Bunsetsu, KuromojiToken } from '../src/types.js'
import { alignAll } from './align.js'
import { parseConlluGold } from './gold.js'
import { alignedToBunsetsu } from './train.js'

/**
 * Where the errors are, on GSD dev: attachment errors on gold boundaries by the type of the
 * dependent, by gold distance, and by forced versus classifier decision; and the chunker's
 * wrong boundaries by the part of speech on each side. A report only: it changes no behavior.
 */

// ---------------------------------------------------------------------------
// Attachment: class of the dependent
// ---------------------------------------------------------------------------

const CASE_PARTICLES = ['が', 'を', 'に', 'で', 'と', 'から', 'より', 'へ'] as const
const TOPIC_PARTICLES = ['は', 'も'] as const
const PARALLEL_PARTICLES = new Set(['と', 'や', 'か'])
const PREDICATE_POS = new Set(['動詞', '形容詞', '助動詞'])

/** POS and pos_detail_1 of a token, as one label. */
export function posLabel(token: KuromojiToken): string {
  return token.pos_detail_1 === '*' || token.pos_detail_1 === ''
    ? token.pos
    : `${token.pos}-${token.pos_detail_1}`
}

/** Row order of the class table. A dependent falls into the first class it matches. */
export const DEPENDENT_CLASSES = [
  ...CASE_PARTICLES.map((p) => `case particle ${p}`),
  'case particle (other)',
  ...TOPIC_PARTICLES.map((p) => `topic particle ${p}`),
  'topic particle (other)',
  'の (adnominal)',
  'adnominal clause',
  'renyō form',
  'parallel',
  'other',
] as const

export type DependentClass = (typeof DEPENDENT_CLASSES)[number]

function surfaceClass(
  prefix: 'case particle' | 'topic particle',
  listed: readonly string[],
  surface: string,
): DependentClass {
  return `${prefix} ${listed.includes(surface) ? surface : '(other)'}` as DependentClass
}

/**
 * The class of bunsetsu[index] as a dependent, decided by its last non-symbol token
 * (`tailToken`), the token before it, and the bunsetsu that follows. The classes are tried
 * in the order of DEPENDENT_CLASSES, so each dependent gets exactly one.
 */
export function classifyDependent(bunsetsu: readonly Bunsetsu[], index: number): DependentClass {
  const current = bunsetsu[index]
  if (current === undefined) throw new Error(`bunsetsu index out of range: ${index}`)
  const tail = tailToken(current)
  const tailAt = current.tokens.lastIndexOf(tail)
  const beforeTail = tailAt > 0 ? current.tokens[tailAt - 1] : undefined
  const afterTail = current.tokens[tailAt + 1]
  const next = bunsetsu[index + 1]

  if (tail.pos === '助詞') {
    if (tail.pos_detail_1 === '格助詞') {
      return surfaceClass('case particle', CASE_PARTICLES, tail.surface_form)
    }
    if (tail.pos_detail_1 === '係助詞') {
      return surfaceClass('topic particle', TOPIC_PARTICLES, tail.surface_form)
    }
    if (tail.pos_detail_1 === '連体化') return 'の (adnominal)'
  }

  const isPredicate = PREDICATE_POS.has(tail.pos)
  if (
    isPredicate &&
    (tail.conjugated_form === '基本形' || tail.basic_form === 'た') &&
    next !== undefined &&
    headToken(next).pos === '名詞'
  ) {
    return 'adnominal clause'
  }

  if (isPredicate && tail.conjugated_form.startsWith('連用')) return 'renyō form'
  if (
    tail.pos === '助詞' &&
    (tail.surface_form === 'て' || tail.surface_form === 'で') &&
    beforeTail !== undefined &&
    PREDICATE_POS.has(beforeTail.pos)
  ) {
    return 'renyō form'
  }

  if (tail.pos === '助詞' && PARALLEL_PARTICLES.has(tail.surface_form)) return 'parallel'
  if (tail.pos === '名詞' && afterTail?.pos === '記号' && afterTail.pos_detail_1 === '読点') {
    return 'parallel'
  }

  return 'other'
}

// ---------------------------------------------------------------------------
// Attachment: one record per non-root bunsetsu, and the tallies
// ---------------------------------------------------------------------------

export const DISTANCE_BUCKETS = ['1', '2', '3-5', '6+', 'leftward'] as const
export type DistanceBucket = (typeof DISTANCE_BUCKETS)[number]

/** Gold distance (head index minus dependent index). A gold head to the left is its own row. */
export function goldDistanceBucket(distance: number): DistanceBucket {
  if (distance < 1) return 'leftward'
  if (distance === 1) return '1'
  if (distance === 2) return '2'
  if (distance <= 5) return '3-5'
  return '6+'
}

export const DECISIONS = ['classifier', 'forced', 'none (sentence-final)'] as const
export type Decision = (typeof DECISIONS)[number]

export type Direction = 'nearer' | 'farther' | 'not comparable'

/**
 * For an error: was the predicted head nearer to the dependent than gold, or farther?
 * Not comparable when the gold head is to the left (the decoder only attaches rightward)
 * or when no head was predicted.
 */
export function errorDirection(
  index: number,
  predictedHead: number | null,
  goldHead: number,
): Direction {
  if (predictedHead === null || goldHead < index) return 'not comparable'
  return predictedHead < goldHead ? 'nearer' : 'farther'
}

export interface AttachmentRecord {
  dependentClass: DependentClass
  /** POS and pos_detail_1 of the last non-symbol token: what the class was decided from. */
  tailPos: string
  distance: DistanceBucket
  decision: Decision
  correct: boolean
  /** Set for errors only. */
  direction?: Direction
}

type Predicted = Bunsetsu & { confidence?: Confidence | null }

/**
 * One record per bunsetsu whose gold head is not null: the same set `computeUAS` counts,
 * so the error rate over all records is 1 - UAS.
 */
export function attachmentRecords(
  gold: readonly Bunsetsu[],
  predicted: readonly Predicted[],
): AttachmentRecord[] {
  const records: AttachmentRecord[] = []
  gold.forEach((g, i) => {
    if (g.head === null) return
    const p = predicted[i]
    if (p === undefined) throw new Error(`no prediction for bunsetsu ${i}`)
    const confidence = p.confidence ?? null
    const correct = p.head === g.head
    records.push({
      dependentClass: classifyDependent(gold, i),
      tailPos: posLabel(tailToken(g)),
      distance: goldDistanceBucket(g.head - i),
      decision:
        confidence === null ? 'none (sentence-final)' : confidence.forced ? 'forced' : 'classifier',
      correct,
      ...(correct ? {} : { direction: errorDirection(i, p.head, g.head) }),
    })
  })
  return records
}

export interface Tally {
  count: number
  errors: number
}

/** Count and error count per key, with every key of `keys` present (zero when unseen). */
export function tallyBy<K extends string>(
  records: readonly AttachmentRecord[],
  keys: readonly K[],
  keyOf: (record: AttachmentRecord) => K,
): Map<K, Tally> {
  const tallies = new Map<K, Tally>(keys.map((k) => [k, { count: 0, errors: 0 }]))
  for (const record of records) {
    const tally = tallies.get(keyOf(record))
    if (tally === undefined) throw new Error(`unknown key: ${keyOf(record)}`)
    tally.count++
    if (!record.correct) tally.errors++
  }
  return tallies
}

// ---------------------------------------------------------------------------
// Boundaries
// ---------------------------------------------------------------------------

export interface BoundaryError {
  kind: 'extra' | 'missing'
  /** POS and pos_detail_1 of the token before and of the token after the boundary. */
  pattern: string
  /**
   * The unit that the wrong boundary falls inside, with `|` at the boundary: the gold bunsetsu
   * for an extra boundary, the chunker's bunsetsu for a missing one.
   */
  example: string
}

function boundarySet(groupSizes: readonly number[]): Set<number> {
  const boundaries = new Set<number>()
  let acc = 0
  for (let i = 0; i < groupSizes.length - 1; i++) {
    acc += groupSizes[i] ?? 0
    boundaries.add(acc)
  }
  return boundaries
}

/** Surface of the group of `groupSizes` that contains the boundary `at`, with `|` at it. */
function markedUnit(
  tokens: readonly KuromojiToken[],
  groupSizes: readonly number[],
  at: number,
): string {
  let start = 0
  for (const size of groupSizes) {
    if (at < start + size) {
      const surface = (from: number, to: number): string =>
        tokens
          .slice(from, to)
          .map((t) => t.surface_form)
          .join('')
      return `${surface(start, at)}|${surface(at, start + size)}`
    }
    start += size
  }
  throw new Error(`boundary ${at} is outside the sentence`)
}

/**
 * Internal boundaries the chunker gets wrong, compared as `accumulateBoundaryCounts` in
 * train/evaluate.ts compares them: extra = predicted but not gold (its false positives),
 * missing = gold but not predicted (its false negatives).
 */
export function boundaryErrors(
  tokens: readonly KuromojiToken[],
  predictedSizes: readonly number[],
  goldSizes: readonly number[],
): BoundaryError[] {
  const predicted = boundarySet(predictedSizes)
  const gold = boundarySet(goldSizes)
  const errors: BoundaryError[] = []
  const push = (kind: BoundaryError['kind'], at: number, unitSizes: readonly number[]): void => {
    const before = tokens[at - 1]
    const after = tokens[at]
    if (before === undefined || after === undefined) {
      throw new Error(`boundary ${at} is outside the sentence`)
    }
    errors.push({
      kind,
      pattern: `${posLabel(before)} / ${posLabel(after)}`,
      example: markedUnit(tokens, unitSizes, at),
    })
  }
  for (const at of [...predicted].sort((a, b) => a - b)) {
    if (!gold.has(at)) push('extra', at, goldSizes)
  }
  for (const at of [...gold].sort((a, b) => a - b)) {
    if (!predicted.has(at)) push('missing', at, predictedSizes)
  }
  return errors
}

export interface BoundaryPattern {
  pattern: string
  count: number
  /** Up to `examplesPerPattern` distinct examples, in corpus order. */
  examples: string[]
}

/** The `limit` most frequent patterns of one kind. Ties keep first-seen order. */
export function topBoundaryPatterns(
  errors: readonly BoundaryError[],
  kind: BoundaryError['kind'],
  limit = 20,
  examplesPerPattern = 3,
): BoundaryPattern[] {
  const patterns = new Map<string, BoundaryPattern>()
  for (const error of errors) {
    if (error.kind !== kind) continue
    const entry = patterns.get(error.pattern) ?? { pattern: error.pattern, count: 0, examples: [] }
    entry.count++
    if (entry.examples.length < examplesPerPattern && !entry.examples.includes(error.example)) {
      entry.examples.push(error.example)
    }
    patterns.set(error.pattern, entry)
  }
  return [...patterns.values()].sort((a, b) => b.count - a.count).slice(0, limit)
}

// ---------------------------------------------------------------------------
// Report
// ---------------------------------------------------------------------------

export interface ErrorBreakdown {
  /** Sentences that survive token alignment, and all sentences in the file. */
  sentences: number
  totalSentences: number
  records: AttachmentRecord[]
  boundaryErrors: BoundaryError[]
  /** Internal boundaries the chunker and gold agree on. */
  boundaryCorrect: number
}

export async function errorBreakdown(conlluPath: string, modelPath: string): Promise<ErrorBreakdown> {
  const model = await LinearModel.load(modelPath)
  const golds = parseConlluGold(await readFile(conlluPath, 'utf-8'))
  const { sentences: aligned, total } = await alignAll(golds)

  const records: AttachmentRecord[] = []
  const errors: BoundaryError[] = []
  let boundaryCorrect = 0
  for (const sentence of aligned) {
    const gold = alignedToBunsetsu(sentence, 'gold')
    const predicted = parseWithModel(alignedToBunsetsu(sentence, 'none'), model, true)
    records.push(...attachmentRecords(gold, predicted))

    const predictedSizes = chunk(sentence.tokens).map((b) => b.tokens.length)
    const goldSizes = sentence.bunsetsu.map((b) => b.tokens.length)
    const sentenceErrors = boundaryErrors(sentence.tokens, predictedSizes, goldSizes)
    errors.push(...sentenceErrors)
    boundaryCorrect +=
      predictedSizes.length - 1 - sentenceErrors.filter((e) => e.kind === 'extra').length
  }

  return {
    sentences: aligned.length,
    totalSentences: total,
    records,
    boundaryErrors: errors,
    boundaryCorrect,
  }
}

function percent(numerator: number, denominator: number): string {
  return denominator === 0 ? '-' : `${((numerator / denominator) * 100).toFixed(2)}%`
}

function tallyTable<K extends string>(
  title: string,
  records: readonly AttachmentRecord[],
  keys: readonly K[],
  keyOf: (record: AttachmentRecord) => K,
): string[] {
  const tallies = tallyBy(records, keys, keyOf)
  const totalErrors = records.filter((r) => !r.correct).length
  const lines = [
    `| ${title} | Count | Errors | Error rate | Share of errors |`,
    '|---|---|---|---|---|',
  ]
  for (const key of keys) {
    const t = tallies.get(key)
    if (t === undefined || t.count === 0) continue
    lines.push(
      `| ${key} | ${t.count} | ${t.errors} | ${percent(t.errors, t.count)} | ${percent(t.errors, totalErrors)} |`,
    )
  }
  lines.push(
    `| **total** | ${records.length} | ${totalErrors} | ${percent(totalErrors, records.length)} | ${percent(totalErrors, totalErrors)} |`,
  )
  return lines
}

function directionTable<K extends string>(
  title: string,
  records: readonly AttachmentRecord[],
  keys: readonly K[],
  keyOf: (record: AttachmentRecord) => K,
): string[] {
  const errors = records.filter((r) => !r.correct)
  const lines = [
    `| ${title} | Errors | Predicted nearer | Predicted farther | Not comparable |`,
    '|---|---|---|---|---|',
  ]
  const row = (label: string, subset: readonly AttachmentRecord[]): string => {
    const cell = (direction: Direction): string => {
      const n = subset.filter((r) => r.direction === direction).length
      return `${n} (${percent(n, subset.length)})`
    }
    return `| ${label} | ${subset.length} | ${cell('nearer')} | ${cell('farther')} | ${cell('not comparable')} |`
  }
  for (const key of keys) {
    const subset = errors.filter((r) => keyOf(r) === key)
    if (subset.length > 0) lines.push(row(key, subset))
  }
  lines.push(row('**total**', errors))
  return lines
}

function boundaryTable(errors: readonly BoundaryError[], kind: BoundaryError['kind']): string[] {
  const total = errors.filter((e) => e.kind === kind).length
  const lines = [
    '| # | Token before / token after | Count | Share | Examples |',
    '|---|---|---|---|---|',
  ]
  topBoundaryPatterns(errors, kind).forEach((p, i) => {
    const examples = p.examples.map((e) => e.replaceAll('|', '｜')).join('、 ')
    lines.push(`| ${i + 1} | ${p.pattern} | ${p.count} | ${percent(p.count, total)} | ${examples} |`)
  })
  return lines
}

export function formatMarkdown(b: ErrorBreakdown): string {
  const extra = b.boundaryErrors.filter((e) => e.kind === 'extra').length
  const missing = b.boundaryErrors.filter((e) => e.kind === 'missing').length
  const errors = b.records.filter((r) => !r.correct).length
  const others = b.records.filter((r) => r.dependentClass === 'other')
  const otherKeys = [...tallyBy(others, [...new Set(others.map((r) => r.tailPos))], (r) => r.tailPos)]
    .sort((a, b) => b[1].count - a[1].count)
    .map(([key]) => key)
  return [
    `GSD dev: ${b.sentences} aligned sentences of ${b.totalSentences}. ` +
      `${b.records.length} non-root bunsetsu, ${errors} attachment errors ` +
      `(UAS ${percent(b.records.length - errors, b.records.length)}).`,
    '',
    '### Attachment errors by class of the dependent',
    '',
    ...tallyTable('Class', b.records, DEPENDENT_CLASSES, (r) => r.dependentClass),
    '',
    '### Class "other" by the POS of its last non-symbol token',
    '',
    ...tallyTable('Last non-symbol token', others, otherKeys, (r) => r.tailPos),
    '',
    '### Attachment errors by gold distance',
    '',
    ...tallyTable('Gold distance', b.records, DISTANCE_BUCKETS, (r) => r.distance),
    '',
    '### Attachment errors by kind of decision',
    '',
    ...tallyTable('Decision', b.records, DECISIONS, (r) => r.decision),
    '',
    '### Direction of the errors',
    '',
    ...directionTable('Class', b.records, DEPENDENT_CLASSES, (r) => r.dependentClass),
    '',
    ...directionTable('Gold distance', b.records, DISTANCE_BUCKETS, (r) => r.distance),
    '',
    ...directionTable('Decision', b.records, DECISIONS, (r) => r.decision),
    '',
    `### Extra boundaries (${extra}; the chunker splits where gold does not)`,
    '',
    `${b.boundaryCorrect} boundaries are correct, ${extra} are extra, ${missing} are missing ` +
      `(precision ${percent(b.boundaryCorrect, b.boundaryCorrect + extra)}, ` +
      `recall ${percent(b.boundaryCorrect, b.boundaryCorrect + missing)}). ` +
      '`｜` marks the wrong boundary inside a gold bunsetsu.',
    '',
    ...boundaryTable(b.boundaryErrors, 'extra'),
    '',
    `### Missing boundaries (${missing}; gold splits where the chunker does not)`,
    '',
    '`｜` marks the missing boundary inside a bunsetsu of the chunker.',
    '',
    ...boundaryTable(b.boundaryErrors, 'missing'),
  ].join('\n')
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: { model: { type: 'string' } } })
  const trainDir = path.dirname(fileURLToPath(import.meta.url))
  const modelPath = values.model
    ? path.resolve(values.model)
    : path.join(path.dirname(trainDir), 'model', 'model.json')

  // GSD dev only: dev is where choices are made; test and PUD are only reported.
  const breakdown = await errorBreakdown(path.join(trainDir, 'data', 'ja_gsd-ud-dev.conllu'), modelPath)
  console.log(formatMarkdown(breakdown))
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  main().catch((err) => {
    console.error(err)
    process.exitCode = 1
  })
}
