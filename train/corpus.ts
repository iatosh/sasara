import { readFile } from 'node:fs/promises'
import { validateParse } from '../src/parser.js'
import { type AlignedSentence, alignAll, alignedToBunsetsu } from './align.js'
import { parseConlluGold } from './gold.js'

/** What the conversion did to one CoNLL-U file. */
export interface GoldCorpusStats {
  /** Sentences in the file. */
  total: number
  /** Dropped by gold.ts: a bunsetsu is not a single subtree of the UD tree. */
  notSubtree: number
  /** Dropped by align.ts: merging could not put every boundary on a token boundary. */
  unaligned: number
  /** Bunsetsu of the aligned sentences before merging. */
  bunsetsu: number
  /** Bunsetsu removed by merging at boundaries that fall inside a token. */
  mergedBunsetsu: number
  /** Sentences in which at least one merge happened. */
  mergedSentences: number
  /** Dropped after conversion: the tree still fails validateParse. */
  invalid: number
  /** Sentences kept: total minus the three kinds of drop. */
  used: number
}

export interface GoldCorpus {
  /** Converted sentences. Every one passes validateParse. */
  sentences: AlignedSentence[]
  stats: GoldCorpusStats
}

/**
 * The one definition of gold, read by training and by evaluation alike: UD words to bunsetsu
 * with coordination in right-headed form (gold.ts), bunsetsu laid over kuromoji tokens with
 * merging (align.ts), and sentences the parser cannot produce (a head to the left, crossing
 * dependencies, a root that is not the last bunsetsu) left out.
 */
export async function loadGoldCorpus(conlluPath: string): Promise<GoldCorpus> {
  return convertGold(await readFile(conlluPath, 'utf-8'))
}

/** The conversion behind loadGoldCorpus, for CoNLL-U text that is already in memory. */
export async function convertGold(source: string): Promise<GoldCorpus> {
  const total = source.match(/^# text =/gm)?.length ?? 0
  const golds = parseConlluGold(source)
  const aligned = await alignAll(golds)
  const sentences = aligned.sentences.filter((s) => validateParse(alignedToBunsetsu(s, 'gold')))

  return {
    sentences,
    stats: {
      total,
      notSubtree: total - golds.length,
      unaligned: aligned.discarded,
      bunsetsu: aligned.bunsetsu,
      mergedBunsetsu: aligned.merged,
      mergedSentences: aligned.mergedSentences,
      invalid: aligned.sentences.length - sentences.length,
      used: sentences.length,
    },
  }
}

/** One line for a script's output: how many sentences are used, merged, and still invalid. */
export function formatGoldCorpusStats(name: string, stats: GoldCorpusStats): string {
  return (
    `${name}: ${stats.used} of ${stats.total} sentences used; ` +
    `${stats.mergedBunsetsu} of ${stats.bunsetsu} bunsetsu merged (in ${stats.mergedSentences} sentences); ` +
    `dropped: ${stats.invalid} still invalid, ${stats.notSubtree} not a subtree, ${stats.unaligned} unaligned`
  )
}
