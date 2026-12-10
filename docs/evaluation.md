# Evaluation

**English** | [日本語](./evaluation.ja.md)

## Dataset and conventions

Trained on UD_Japanese-GSD (7,050 training sentences), evaluated on the GSD test set and on UD_Japanese-PUD (an out-of-domain parallel corpus of news and Wikipedia text).

UAS and boundary F1 need the gold bunsetsu boundaries to fall on kuromoji token boundaries, so sentences whose tokenization is inconsistent with kuromoji are excluded from them (507 of 543 GSD test sentences; 951 of 1,000 PUD sentences). End-to-end accuracy compares character spans and uses every sentence. The trained `model.json` is 692,075 bytes (165,742 bytes gzipped): the parser weights, and 132,016 bytes of chunker weights.

## Accuracy

| Dataset | UAS (head accuracy, root excluded) | Bunsetsu boundary F1 |
|---|---|---|
| GSD test | **83.31%** | 98.51% (P=98.26% / R=98.75%) |
| PUD (out-of-domain) | **81.41%** | 98.92% (P=98.79% / R=99.05%) |

> [!IMPORTANT]
> UAS is measured against gold bunsetsu segmentation, i.e. it is the accuracy of the attachment parser alone. Boundary F1 is a separate metric for the default chunker (see [Chunker](#chunker)). End-to-end accuracy (automatic chunking followed by parsing) is lower than either number, since it compounds both error sources.

### End-to-end accuracy

What a caller of `parse()` gets: the raw text is tokenized, chunked automatically, and parsed, and the result is compared with gold by character offset.

| Dataset | Sentences | Precision | Recall | F1 |
|---|---|---|---|---|
| GSD test | 543 | 77.22% | 77.01% | **77.11%** |
| PUD (out-of-domain) | 999 | 77.73% | 77.53% | **77.63%** |

- A predicted dependency is correct when its dependent span and its head span both equal gold bunsetsu spans, and the gold dependent attaches to that gold head.
- Precision is correct dependencies over predicted non-root bunsetsu; recall is correct dependencies over gold non-root bunsetsu.
- One PUD sentence is skipped because its gold bunsetsu do not form single subtrees.

The number is below UAS because one dependency needs two exactly matching spans: 95% of predicted bunsetsu on GSD test match a gold span exactly, and both ends match for 92% of predicted dependencies. Boundary F1 looks higher because it scores each boundary on its own, on the aligned sentences only.

## Chunker

Two chunkers were compared on GSD dev (issue #2). The parser weights are the same in every row, so the end-to-end column shows what the chunker alone changes.

| Chunker | Boundary F1 | End-to-end F1 | Added to the model |
|---|---|---|---|
| Rules of 0.2.0 (independent words start a bunsetsu) | 87.89% | 45.08% | 0 |
| Rules (`chunk()`) | 97.93% | 75.96% | 0 |
| Learned boundary classifier, seeds 1, 2, 3: mean [min-max] | 98.42% [98.40-98.43] | 76.46% [76.39-76.61] | 133,934 bytes [93,942-160,402] |
| Learned boundary classifier with the rule decision as a feature: mean [min-max] | **98.59%** [98.54-98.63] | **77.59%** [77.41-77.73] | 91,315 bytes [67,298-132,016] |

- **Rules** are the eight rules in [algorithm.md](./algorithm.md#chunking). They are deterministic and add nothing to the model. `npx tsx train/ablation-chunker.ts` prints what each rule contributes.
- **The learned chunker** is an averaged perceptron that decides, for each token, whether it starts a bunsetsu. `npx tsx train/train-chunker.ts` trains it with three seeds and prints the comparison.
- **The default is the learned chunker with the rule feature.** It beats the rules, and the classifier without the rule feature, by more than the range between seeds on both metrics, and the model stays under 1 MB. `loadParser()` and `parse()` use it whenever the model has a `chunker` key, which the bundled model does (seed 1: 132,016 bytes). `loadParser({ chunker: 'rules' })` chunks with the rules instead. The exported `chunk()` is always the rules.

On the other datasets, which played no part in the choice:

| Dataset | Rules: boundary F1 | Rules: end-to-end F1 | Default: boundary F1 | Default: end-to-end F1 |
|---|---|---|---|---|
| GSD test | 97.79% | 74.59% | 98.51% | 77.11% |
| PUD (out-of-domain) | 98.25% | 75.62% | 98.92% | 77.63% |

## Speed

| Stage | Throughput | Per sentence |
|---|---|---|
| `parse()` end-to-end (tokenize + chunk + decode) | **9,103 ± 328 sent/s** (205,267 tok/s) | 0.110 ms |
| Attachment decoding only (`decodeShiftReduce`) | 52,756 ± 2,841 sent/s (1,190,467 tok/s) | 0.019 ms |

Decoding accounts for roughly a sixth of end-to-end time; the rest is kuromoji's morphological analysis and the boundary classifier. With the rule-based chunker of 0.2.0 the end-to-end figure was 13,317 ± 484 sent/s (0.076 ms), so the classifier costs about 0.03 ms per sentence. These figures were taken while other jobs were running on the machine, so they are less exact than the standard deviation suggests.

Measurement conventions:

- One run is a single pass over the whole GSD test set (507 sentences / 11,479 tokens). One invocation of `train/evaluate.ts` does 10 runs and prints their mean. Reported figures are the mean over 5 invocations, with the sample standard deviation of the 5 invocation means; between invocations on one machine the mean moves by several percent, and sometimes by more than 10%.
- One warm-up pass precedes the measured runs, so JIT warm-up and the one-time kuromoji dictionary load are excluded. In production the dictionary load usually dominates a short-lived process.
- kuromojin's LRU tokenization cache is disabled during the benchmark (`tokenize(text, { noCacheTokenize: true })`). Leaving it on lets every run after the first skip morphological analysis entirely, inflating end-to-end throughput roughly threefold.
- Environment: Apple M5 Pro, Node.js 26.

Reproduce with `npx tsx train/evaluate.ts`, which prints one invocation: the mean of its 10 runs and the sample standard deviation of the per-run throughput. Set `SPEED_RUNS` to change the repetition count (`SPEED_RUNS=0` skips the benchmark).

## Benchmark

`npm run bench` prints every number above in one table, so results from different experiments can be compared. It needs the three treebanks in `train/data/` (`npx tsx train/download-gsd.ts` and `npx tsx train/download-pud.ts`).

```bash
npm run bench                                    # Markdown table
npm run bench -- --compare bench/baseline.json   # each cell also shows the difference from the baseline
npm run --silent bench -- --json                 # the same numbers as JSON
npm run bench -- --model path/to/model.json      # another model (default: model/model.json)
```

- One row each for GSD dev, GSD test, and PUD: the sentence counts (aligned / all), UAS, boundary precision, recall, and F1, and end-to-end precision, recall, and F1.
- Below it, the model size raw and gzipped, and sentences per second for attachment decoding alone and end to end (the mean of 10 runs on GSD test, measured as in [Speed](#speed)), with the CPU and the Node.js version.
- The boundary and end-to-end columns use the chunker `loadParser()` would use for that model: its `chunker` weights if it has them, the rules otherwise.
- `bench/baseline.json` is the `--json` output for the `model/model.json` on `main`. With `--compare`, differences are in points for accuracy, bytes for size, and percent for speed.
- Accuracy and size are deterministic. Speed is not: it can move by more than 10% between invocations on one machine, and its difference is left out when the baseline was measured on a different CPU.

Where the table is attached is in [CONTRIBUTING.md](../CONTRIBUTING.md#benchmark-results).

## How trustworthy is `probability`?

`probability` comes from fitting Platt scaling (a sigmoid) to pairs of `|score|` and decision correctness. The discriminative power of `|score|` itself is AUROC 0.81 (dev set, non-forced decisions) — strong enough for practical thresholding.

Calibration quality (dev set, predicted probability vs. observed accuracy per bin):

![Reliability diagram: predicted probability vs. observed accuracy](./assets/reliability.svg)

| Predicted | Count | Mean predicted | Observed accuracy |
|---|---|---|---|
| 50–60% | 137 | 58.7% | 66.4% |
| 60–70% | 473 | 64.8% | 61.5% |
| 70–80% | 554 | 75.2% | 76.0% |
| 80–90% | 821 | 85.5% | 84.8% |
| 90–100% | 1,348 | 94.6% | 95.1% |

Brier score: 0.1237 (all arcs). Forced merges (`forced=true`, ~35% of all attachments) have nearly the same error rate as classifier decisions (16.1% vs. 17.4%), so the same calibration is applied to both.

The diagram is regenerated with `npx tsx train/generate-reliability-svg.ts`.
