#!/usr/bin/env node
import { readFile } from 'node:fs/promises'
import { createInterface } from 'node:readline'
import { tokenize } from 'kuromojin'
import { HELP_TEXT, parseArgs, type CliOptions } from './cli-args.js'
import { renderJson, renderList, renderTree } from './cli-render.js'
import { chunk } from './chunker.js'
import { loadParser } from './inference.js'
import type { Bunsetsu } from './types.js'

async function getVersion(): Promise<string> {
  const url = new URL('../package.json', import.meta.url)
  const raw = await readFile(url, 'utf-8')
  return (JSON.parse(raw) as { version: string }).version
}

async function readStdinSentences(): Promise<string[]> {
  const rl = createInterface({ input: process.stdin, terminal: false })
  const lines: string[] = []
  for await (const line of rl) {
    if (line.trim() !== '') lines.push(line)
  }
  return lines
}

function render(bunsetsu: Bunsetsu[], opts: CliOptions): string {
  switch (opts.format) {
    case 'json':
      return renderJson(bunsetsu)
    case 'list':
      return renderList(bunsetsu, { confidence: opts.confidence, showHead: !opts.chunkOnly })
    case 'tree':
      return renderTree(bunsetsu, { confidence: opts.confidence })
  }
}

async function main(): Promise<void> {
  let opts: CliOptions
  try {
    opts = parseArgs(process.argv.slice(2))
  } catch (err) {
    console.error((err as Error).message)
    console.error(`\n${HELP_TEXT}`)
    process.exitCode = 1
    return
  }

  if (opts.help) {
    console.log(HELP_TEXT)
    return
  }
  if (opts.version) {
    console.log(await getVersion())
    return
  }

  const sentences = opts.text !== undefined ? [opts.text] : await readStdinSentences()
  if (sentences.length === 0) {
    console.error('No input. Pass a sentence as a command-line argument or pipe it via stdin.')
    console.error(`\n${HELP_TEXT}`)
    process.exitCode = 1
    return
  }

  const tokenizeOptions = opts.dicPath ? { dicPath: opts.dicPath } : undefined

  if (opts.chunkOnly) {
    for (const sentence of sentences) {
      const tokens = await tokenize(sentence, tokenizeOptions)
      console.log(render(chunk([...tokens]), opts))
    }
    return
  }

  const parser = await loadParser({
    modelPath: opts.model,
    dicPath: opts.dicPath,
    confidence: opts.confidence,
  })
  for (const sentence of sentences) {
    const bunsetsu = await parser.parse(sentence, opts.confidence)
    console.log(render(bunsetsu, opts))
  }
}

main().catch((err) => {
  console.error((err as Error).message)
  process.exitCode = 1
})
