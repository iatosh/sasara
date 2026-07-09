import { defineConfig } from 'tsdown'

export default defineConfig([
  {
    entry: ['src/index.ts'],
    format: ['esm', 'cjs'],
    dts: true,
    clean: true,
  },
  {
    // top-level await in the CLI entry is incompatible with cjs output; ESM-only bin is fine.
    entry: ['src/cli.ts'],
    format: ['esm'],
    dts: false,
  },
])
