import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const REPO_RAW_BASE =
  'https://raw.githubusercontent.com/UniversalDependencies/UD_Japanese-GSD/master'

const SPLITS = ['train', 'dev', 'test'] as const

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data')

async function downloadSplit(split: (typeof SPLITS)[number]): Promise<void> {
  const filename = `ja_gsd-ud-${split}.conllu`
  const url = `${REPO_RAW_BASE}/${filename}`
  const res = await fetch(url)
  if (!res.ok) {
    throw new Error(`failed to download ${url}: ${res.status} ${res.statusText}`)
  }
  const text = await res.text()
  await writeFile(path.join(DATA_DIR, filename), text, 'utf-8')
  console.log(`saved ${filename} (${text.length} bytes)`)
}

async function main(): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true })
  for (const split of SPLITS) {
    await downloadSplit(split)
  }
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
