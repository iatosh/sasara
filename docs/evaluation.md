# Evaluation

**English** | [日本語](./evaluation.ja.md)

## Dataset and conventions

Trained on UD_Japanese-GSD (7,050 training sentences), evaluated on the GSD test set and on UD_Japanese-PUD (an out-of-domain parallel corpus of news and Wikipedia text).

UAS and boundary F1 need the gold bunsetsu boundaries to fall on kuromoji token boundaries, so sentences whose tokenization is inconsistent with kuromoji are excluded from them (507 of 543 GSD test sentences; 951 of 1,000 PUD sentences). End-to-end accuracy compares character spans and uses every sentence. The trained `model.json` is 560,048 bytes (116,428 bytes gzipped).

## Accuracy

| Dataset | UAS (head accuracy, root excluded) | Bunsetsu boundary F1 |
|---|---|---|
| GSD test | **83.31%** | 87.15% (P=84.71% / R=89.74%) |
| PUD (out-of-domain) | **81.41%** | 89.77% (P=86.30% / R=93.52%) |

> [!IMPORTANT]
> UAS is measured against gold bunsetsu segmentation, i.e. it is the accuracy of the attachment parser alone. Boundary F1 is a separate metric for the chunker. End-to-end accuracy (automatic chunking followed by parsing) is lower than either number, since it compounds both error sources.

### End-to-end accuracy

What a caller of `parse()` gets: the raw text is tokenized, chunked automatically, and parsed, and the result is compared with gold by character offset.

| Dataset | Sentences | Precision | Recall | F1 |
|---|---|---|---|---|
| GSD test | 543 | 41.78% | 43.95% | **42.83%** |
| PUD (out-of-domain) | 999 | 42.90% | 46.25% | **44.51%** |

- A predicted dependency is correct when its dependent span and its head span both equal gold bunsetsu spans, and the gold dependent attaches to that gold head.
- Precision is correct dependencies over predicted non-root bunsetsu; recall is correct dependencies over gold non-root bunsetsu.
- One PUD sentence is skipped because its gold bunsetsu do not form single subtrees.

The number is far below UAS because one dependency needs two exactly matching spans: 70% of predicted bunsetsu on GSD test match a gold span exactly, and both ends match for 49% of predicted dependencies. Boundary F1 looks higher because it scores each boundary on its own, on the aligned sentences only.

## Speed

| Stage | Throughput | Per sentence |
|---|---|---|
| `parse()` end-to-end (tokenize + chunk + decode) | **13,317 ± 484 sent/s** (300,472 tok/s) | 0.076 ms |
| Attachment decoding only (`decodeShiftReduce`) | 54,795 ± 1,733 sent/s (1,237,085 tok/s) | 0.018 ms |

Decoding accounts for roughly a quarter of end-to-end time; the rest is kuromoji's morphological analysis. Making the model heavier is therefore comparatively cheap in wall-clock terms.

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
