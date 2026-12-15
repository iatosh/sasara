import { createReadStream } from 'node:fs'
import { createInterface } from 'node:readline'
import type { Bunsetsu } from '../src/types.js'
import { alignedToBunsetsu } from './align.js'
import { convertGold } from './corpus.js'

/** Sentences converted at a time, so that the tokens of a whole silver corpus are never in memory. */
const CHUNK_SENTENCES = 5000

async function* conlluChunks(file: string, chunkSentences: number): AsyncGenerator<string> {
  let lines: string[] = []
  let sentences = 0
  for await (const line of createInterface({ input: createReadStream(file, 'utf-8') })) {
    lines.push(line)
    if (line === '' && ++sentences === chunkSentences) {
      yield `${lines.join('\n')}\n`
      lines = []
      sentences = 0
    }
  }
  if (lines.some((l) => l !== '')) yield `${lines.join('\n')}\n`
}

export interface SilverChunk {
  /** Sentences in the chunk as read from the file. */
  read: number
  /** The sentences that survive the same conversion as gold (corpus.ts). */
  sentences: Bunsetsu[][]
}

/**
 * Silver data: sentences labeled by a stronger parser, in the CoNLL-U form of the gold
 * treebank. They go through the conversion gold goes through, a chunk at a time.
 */
export async function* silverChunks(
  files: readonly string[],
  chunkSentences = CHUNK_SENTENCES,
): AsyncGenerator<SilverChunk> {
  for (const file of files) {
    for await (const chunk of conlluChunks(file, chunkSentences)) {
      const corpus = await convertGold(chunk)
      yield {
        read: corpus.stats.total,
        sentences: corpus.sentences.map((s) => alignedToBunsetsu(s, 'gold')),
      }
    }
  }
}
