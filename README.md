# sasara（簓）

**English** | [日本語](./README.ja.md)

A Japanese **bunsetsu-level dependency parser** for npm. Inference runs on a lightweight linear model (~550KB) with no neural network, so the package stays dependency-light and works in both Node.js and the browser.

## Features

- **Small and fast** — the trained model is ~550KB. For a typical 10–20 bunsetsu sentence, parsing takes microseconds; morphological analysis dominates the runtime
- **Calibrated confidence scores** — each attachment decision can return a probability of being correct
- **Browser-ready** — dictionary and model paths are injectable, so it bundles cleanly
- **Written in TypeScript** — type definitions included

## Installation

```bash
npm install sasara
```

## Usage

```js
import { parse } from 'sasara'

const bunsetsu = await parse('太郎は花子に本を渡した。')
for (const b of bunsetsu) {
  console.log(b.surface, '->', b.head)
}
// 太郎は -> 3
// 花子に -> 3
// 本を -> 3
// 渡した。 -> null
```

`parse()` automatically loads the bundled trained model on first call.

### Confidence scores

```js
import { loadParser } from 'sasara'

const parser = await loadParser({ confidence: true })
const bunsetsu = await parser.parse('太郎は花子に本を渡した。')

for (const b of bunsetsu) {
  console.log(b.surface, '->', b.head, b.confidence)
  // { score: 12.3, probability: 0.91, forced: false }
}
```

### Parsing from a token stream (synchronous)

If you already have morphological analysis results, pass `kuromojin` tokens directly.

```js
import { tokenize } from 'kuromojin'
import { loadParser } from 'sasara'

const parser = await loadParser()
const tokens = await tokenize('太郎は花子に本を渡した。')
const bunsetsu = parser.parseSync(tokens)
```

### Bunsetsu chunking only

If you don't need dependencies, the chunker is available on its own.

```js
import { tokenize } from 'kuromojin'
import { chunk } from 'sasara'

const bunsetsu = chunk(await tokenize('太郎は花子に本を渡した。'))
// head is left unset (null)
```

> [!NOTE]
> Input is expected to be a **single sentence**. Splitting a document into sentences is the caller's responsibility.

## Output format

Each bunsetsu (phrase unit) is a `Bunsetsu` object.

```ts
interface Bunsetsu {
  index: number            // position of this bunsetsu in the sentence
  tokens: KuromojiToken[]  // morphemes that make up the bunsetsu
  surface: string          // surface string
  head: number | null      // index of the head bunsetsu; null for the root (sentence-final)
}
```

With `confidence: true`, each bunsetsu carries a `confidence` field (the root gets `null`).

```ts
interface Confidence {
  score: number        // raw attach-decision score (positive = attach, negative = shift)
  probability: number  // P(this attachment is correct), Platt-calibrated from |score|
  forced: boolean      // true if merged by the end-of-sentence fallback, not a classifier decision
}
```

## Accuracy

Trained on UD_Japanese-GSD (7,050 training sentences), evaluated on the GSD test set and on UD_Japanese-PUD (an out-of-domain parallel corpus of news and Wikipedia text).

| Dataset | UAS (head accuracy, root excluded) | Bunsetsu boundary F1 |
|---|---|---|
| GSD test | **83.31%** | 87.15% (P=84.71% / R=89.74%) |
| PUD (out-of-domain) | **81.41%** | 89.77% (P=86.30% / R=93.52%) |

> [!IMPORTANT]
> UAS is measured against gold bunsetsu segmentation, i.e. it is the accuracy of the attachment parser alone. Boundary F1 is a separate metric for the chunker. End-to-end accuracy (automatic chunking followed by parsing) is lower than either number, since it compounds both error sources.

Sentences whose tokenization is inconsistent with kuromoji are excluded from evaluation (507 of 543 GSD test sentences; 951 of 1,000 PUD sentences). The trained `model.json` is 560,048 bytes.

### How trustworthy is `probability`?

`probability` comes from fitting Platt scaling (a sigmoid) to pairs of `|score|` and decision correctness. The discriminative power of `|score|` itself is AUROC 0.81 (dev set, non-forced decisions) — strong enough for practical thresholding.

Calibration quality (dev set, predicted probability vs. observed accuracy per bin):

| Predicted | Count | Mean predicted | Observed accuracy |
|---|---|---|---|
| 50–60% | 137 | 58.7% | 66.4% |
| 60–70% | 473 | 64.8% | 61.5% |
| 70–80% | 554 | 75.2% | 76.0% |
| 80–90% | 821 | 85.5% | 84.8% |
| 90–100% | 1,348 | 94.6% | 95.1% |

Brier score: 0.1237 (all arcs). Forced merges (`forced=true`, ~35% of all attachments) have nearly the same error rate as classifier decisions (16.1% vs. 17.4%), so the same calibration is applied to both.

## Algorithm

1. Morphological analysis with [kuromojin](https://github.com/azu/kuromojin) (IPAdic)
2. Rule-based chunking into bunsetsu using IPAdic part-of-speech tags (independent words start a new bunsetsu; function words, suffixes, and punctuation attach to the previous one; compound nouns merge)
3. Dependency attachment by shift-reduce parsing. Japanese bunsetsu dependencies obey strong constraints — every dependency points rightward, dependencies never cross, and the sentence-final bunsetsu is the root. Each decision point (merge a bunsetsu into its stack neighbor or not) is scored by an **averaged-perceptron linear model**, in the family of Sassano's (2004) linear-time shift-reduce method
4. Features include POS, surface form, and inflection of the head and tail morphemes of both bunsetsu, particle identity (は, が, を, に, ...), bucketed distance, intervening commas and brackets, dynamic partial-tree information (e.g. the particle set of dependents already attached to a candidate head), and conjunctions of these. Surface forms seen fewer than 3 times in training are collapsed into a shared bucket to curb vocabulary overfitting
5. Bunsetsu still unattached at the end of the sentence are force-merged into the final bunsetsu (detectable via `confidence.forced`)

## Limitations

- Input is assumed to be a single sentence (sentence splitting is up to the caller)
- Morphological analysis depends on the IPAdic tagset (UniDic and other dictionaries are not supported)
- Structures that violate the rightward/non-crossing/single-root constraints (e.g. inversion) cannot be represented

## Browser usage

Browsers have no filesystem, so fetch the model JSON yourself and pass it via the `model` option. The kuromoji dictionary location must also be specified with `dicPath`.

```js
import { loadParser } from 'sasara'

const model = await fetch('/assets/model.json').then((r) => r.json())
const parser = await loadParser({
  model,
  dicPath: '/assets/dict/', // where the kuromoji dictionary files (.dat.gz) are served
})
```

The model JSON ships in the package at `sasara/model/model.json`; copy it as an asset at build time.

## License

- Code: [MIT](./LICENSE)
- `model/model.json` is a derivative of [UD_Japanese-GSD](https://github.com/UniversalDependencies/UD_Japanese-GSD) (curated by Megagon Labs) and is therefore licensed **CC BY-SA 4.0**. Commercial use is allowed; redistribution and modification require attribution to the source corpus and the same license
- [UD_Japanese-PUD](https://github.com/UniversalDependencies/UD_Japanese-PUD) (CC BY-SA 4.0) is used for evaluation only and is not included in the distribution
