import { mkdir, writeFile } from 'node:fs/promises'
import path from 'node:path'
import { fileURLToPath } from 'node:url'

const URL =
  'https://raw.githubusercontent.com/UniversalDependencies/UD_Japanese-PUD/master/ja_pud-ud-test.conllu'

const DATA_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), 'data')

async function main(): Promise<void> {
  await mkdir(DATA_DIR, { recursive: true })
  const res = await fetch(URL)
  if (!res.ok) {
    throw new Error(`failed to download ${URL}: ${res.status} ${res.statusText}`)
  }
  const text = await res.text()
  const filename = 'ja_pud-ud-test.conllu'
  await writeFile(path.join(DATA_DIR, filename), text, 'utf-8')
  console.log(`saved ${filename} (${text.length} bytes)`)
}

main().catch((err) => {
  console.error(err)
  process.exitCode = 1
})
