#!/usr/bin/env node
import { parse } from './index.js'

const text = process.argv[2]

if (!text) {
  console.error('使い方: sasara "解析したい文"')
  process.exit(1)
}

const bunsetsu = await parse(text)

for (const b of bunsetsu) {
  const target = b.head === null ? '(root)' : `→ ${bunsetsu[b.head]?.surface}`
  console.log(`[${b.index}] ${b.surface} ${target}`)
}
