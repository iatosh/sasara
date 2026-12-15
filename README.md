# sasara (簓)

**English** | [日本語](./README.ja.md)

An npm package that splits a Japanese sentence into bunsetsu (phrase units) and returns the dependencies between them. It runs in Node.js and in the browser.

```bash
npx sasara "太郎は花子に本を渡した。"
# [3] 渡した。
# ├── [0] 太郎は
# ├── [1] 花子に
# └── [2] 本を
```

## Features

- **Small**: the trained model is about 460 KB (about 270 KB gzipped). No neural network
- **Fast**: 0.2 ms or less per sentence, morphological analysis included
- **Confidence**: can return, for each dependency, the probability that it is right
- **Runs anywhere**: Node.js, browsers, ESM, CommonJS. Type definitions included
- **One dependency**: [kuromojin](https://github.com/azu/kuromojin) (IPAdic) for morphological analysis

## Install

```bash
npm install sasara
```

## Usage

```js
import { parse } from 'sasara'

const bunsetsu = await parse('太郎は花子に本を渡した。')
for (const b of bunsetsu) console.log(b.index, b.surface, '->', b.head)
// 0 太郎は -> 3
// 1 花子に -> 3
// 2 本を -> 3
// 3 渡した。 -> null
```

`head` is the index of the bunsetsu this one depends on. It is `null` for the last bunsetsu of the sentence.

> [!NOTE]
> The input is one sentence. Split a text of several sentences before calling.

### With confidence

```js
import { loadParser } from 'sasara'

const parser = await loadParser({ confidence: true })
const bunsetsu = await parser.parse('太郎は花子に本を渡した。')
console.log(bunsetsu[1].confidence)
// { score: 1716.8, probability: 0.97, forced: true }
```

### From tokens (synchronous)

```js
import { tokenize } from 'kuromojin'
import { loadParser } from 'sasara'

const parser = await loadParser()
const bunsetsu = parser.parseSync(await tokenize('太郎は花子に本を渡した。'))
```

### Chunking only

```js
import { tokenize } from 'kuromojin'
import { chunk } from 'sasara'

const bunsetsu = chunk(await tokenize('太郎は花子に本を渡した。'))
// every head is null
```

`chunk()` uses rules alone. `parse()` and `loadParser()` use a learned classifier, which places boundaries slightly more accurately.

### In the browser

A browser cannot find the model and the dictionary by itself, so pass both.

```js
import { loadParser } from 'sasara'

const model = await fetch('/assets/model.json').then((r) => r.json())
const parser = await loadParser({ model, dicPath: '/assets/dict/' })
```

- The model is `sasara/model/model.json` in the package. Copy it as an asset at build time
- `dicPath` is where the kuromoji dictionary files (`.dat.gz`) are served

## API

| Function | Description |
|---|---|
| `parse(text, dicPath?)` | Parses one sentence and returns `Promise<Bunsetsu[]>`. Loads the bundled model on first call |
| `loadParser(options?)` | Creates a parser with options. Returns `Promise<Parser>` |
| `parser.parse(text)` | Parses one sentence (asynchronous) |
| `parser.parseSync(tokens)` | Parses kuromojin tokens (synchronous) |
| `chunk(tokens)` | Splits into bunsetsu by rules. Assigns no heads |

Options of `loadParser()`:

| Option | Default | Description |
|---|---|---|
| `confidence` | `false` | Attach `confidence` to each bunsetsu |
| `chunker` | `'model'` | How to split into bunsetsu: `'model'` is the learned classifier, `'rules'` is rules alone |
| `model` | bundled model | A loaded model JSON. Required in the browser |
| `modelPath` | bundled model | Path to a model JSON (Node.js) |
| `dicPath` | kuromojin's default | Where the kuromoji dictionary is. Required in the browser |

### Output

```ts
interface Bunsetsu {
  index: number            // index of the bunsetsu
  surface: string          // text of the bunsetsu
  tokens: KuromojiToken[]  // the morphemes it consists of
  head: number | null      // index of the bunsetsu it depends on; null for the last one
}

// With confidence: true, each bunsetsu also has confidence (null for the last one)
interface Confidence {
  probability: number  // probability that this dependency is right (calibrated)
  score: number        // raw score of the decision
  forced: boolean      // true if the head was forced at the end of the sentence (no classifier decision)
}
```

## CLI

```bash
npx sasara "太郎は花子に本を渡した。"         # tree
npx sasara -f list "太郎は花子に本を渡した。"  # one bunsetsu per line
npx sasara -f json -c "太郎は花子に本を渡した。" | jq '.[].surface'
cat sentences.txt | npx sasara -f json         # from standard input, one sentence per line
```

| Option | Description |
|---|---|
| `-f, --format <tree\|list\|json>` | Output format. Default `tree` |
| `-c, --confidence` | Add the probability of each dependency, e.g. `(0.97)`. `*` marks a forced attachment at the end of the sentence |
| `--chunk` | Split into bunsetsu only |
| `--model <path>` | Use another model |
| `--dic <path>` | Where the kuromoji dictionary is |

## Accuracy and speed

| Dataset | Head accuracy (UAS) | Bunsetsu boundary F1 | Dependency F1 from raw text |
|---|---|---|---|
| UD_Japanese-GSD test | 87.60% | 98.45% | 82.19% |
| UD_Japanese-PUD (another domain) | 88.28% | 98.89% | 85.12% |

- Head accuracy is measured with gold bunsetsu given
- The last column chunks and parses raw text
- Speed is 0.2 ms or less per sentence on an Apple M5 Pro with Node.js 26. About two thirds of that is morphological analysis and chunking
- How these are measured, the error breakdown, calibration of the confidence, and the record of experiments are in [docs/evaluation.md](./docs/evaluation.md)
- How it works is in [docs/algorithm.md](./docs/algorithm.md)

## Good to know

- Bunsetsu follow the definition of UD_Japanese-GSD, which differs in places from the Kyoto Corpus family (CaboCha, KNP)
- A head is always a bunsetsu to the right. Crossing dependencies are never produced
- Morphological analysis is fixed to kuromoji with IPAdic. Tokens from another dictionary are not supported
- The training data is mostly news, web, and Wikipedia text. Accuracy is lower on spoken language and specialist documents

## Development

```bash
npm install
npm run typecheck && npm run build && npm test
npx tsx train/download-gsd.ts && npx tsx train/download-pud.ts   # fetch the evaluation data into train/data/
npm run bench -- --compare bench/baseline.json                    # accuracy, size, and speed against the baseline
```

- Conventions for issues, branches, pull requests, and commits: [CONTRIBUTING.md](./CONTRIBUTING.md)
- Rebuilding the model: `npx tsx train/build-production-model.ts`
- How the extra training data is made: [train/silver/README.md](./train/silver/README.md)

## License

- Code: [MIT](./LICENSE)
- Model (`model/model.json`): **CC BY-SA 4.0**. Commercial use is allowed. Redistribution and modification require attribution to the two sources below and the same license
  - [UD_Japanese-GSD](https://github.com/UniversalDependencies/UD_Japanese-GSD) (CC BY-SA 4.0)
  - Japanese Wikipedia text (CC BY-SA 4.0; the dump of 2023-11-01, [`wikimedia/wikipedia`](https://huggingface.co/datasets/wikimedia/wikipedia))

About the training data:

- The Wikipedia sentences were labeled automatically with [GiNZA](https://github.com/megagonlabs/ginza) 5 and its model `ja_ginza_electra` (MIT, Megagon Labs)
- The package contains only the trained weights. The Wikipedia text and the labels are not included
- [UD_Japanese-PUD](https://github.com/UniversalDependencies/UD_Japanese-PUD) (CC BY-SA 3.0) is used for evaluation and is not included
