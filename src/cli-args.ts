export interface CliOptions {
  text?: string
  format: 'tree' | 'list' | 'json'
  confidence: boolean
  model?: string
  dicPath?: string
  chunkOnly: boolean
  help: boolean
  version: boolean
}

const VALID_FORMATS = new Set(['tree', 'list', 'json'])

/** Parses argv (no dependencies, no external arg-parsing library). Throws on invalid input. */
export function parseArgs(argv: readonly string[]): CliOptions {
  const opts: CliOptions = {
    format: 'tree',
    confidence: false,
    chunkOnly: false,
    help: false,
    version: false,
  }
  let formatExplicit = false
  const positional: string[] = []

  for (let i = 0; i < argv.length; i++) {
    const arg = argv[i]!
    switch (arg) {
      case '-h':
      case '--help':
        opts.help = true
        break
      case '-v':
      case '--version':
        opts.version = true
        break
      case '-c':
      case '--confidence':
        opts.confidence = true
        break
      case '--chunk':
        opts.chunkOnly = true
        break
      case '-f':
      case '--format': {
        const value = argv[++i]
        if (value === undefined || !VALID_FORMATS.has(value)) {
          throw new Error(`invalid --format value: ${value ?? '(missing)'} (expected tree, list, or json)`)
        }
        opts.format = value as CliOptions['format']
        formatExplicit = true
        break
      }
      case '--model':
        opts.model = argv[++i]
        if (opts.model === undefined) throw new Error('--model requires a path argument')
        break
      case '--dic':
        opts.dicPath = argv[++i]
        if (opts.dicPath === undefined) throw new Error('--dic requires a path argument')
        break
      default:
        if (arg.startsWith('-') && arg !== '-') {
          throw new Error(`unknown option: ${arg}`)
        }
        positional.push(arg)
    }
  }

  if (positional.length > 0) opts.text = positional.join(' ')

  if (opts.chunkOnly) {
    if (formatExplicit && opts.format === 'tree') {
      throw new Error('--format tree is not supported with --chunk (use list or json)')
    }
    if (!formatExplicit) opts.format = 'list'
  }

  return opts
}

export const HELP_TEXT = `Usage: sasara [options] [text]

Parse Japanese bunsetsu-level dependencies. If [text] is omitted, reads
sentences from stdin (one sentence per line).

Options:
  -f, --format <tree|list|json>  Output format (default: tree)
                                    tree  root-down dependency tree (tree-command style)
                                    list  [index] surface -> target, one line per bunsetsu
                                    json  Bunsetsu[] as JSON (includes tokens)
  -c, --confidence               Annotate each bunsetsu with its attach probability,
                                    e.g. (0.91). A trailing * marks a forced
                                    end-of-sentence merge, e.g. (0.91*).
      --model <path>             Path to a model.json (default: bundled model)
      --dic <path>               kuromoji dictionary path
      --chunk                    Only chunk into bunsetsu, skip dependency parsing
                                    (tree format is not available with --chunk)
  -h, --help                     Show this help
  -v, --version                  Show version

Examples:
  sasara "太郎は花子に本を渡した。"
  sasara -f json -c "太郎は花子に本を渡した。" | jq '.[].surface'
  echo "太郎は花子に本を渡した。" | sasara -f list
`
