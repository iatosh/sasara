# Evaluation

**English** | [日本語](./evaluation.ja.md)

## Dataset and conventions

Trained on UD_Japanese-GSD (7,024 of its 7,050 training sentences), evaluated on the GSD test set (542 of 543 sentences) and on UD_Japanese-PUD (an out-of-domain parallel corpus of news and Wikipedia text; 993 of 1,000 sentences).

Training and every score below read the same gold, converted from the treebank as described in [Gold conversion](#gold-conversion). The trained `model.json` is 833,948 bytes (174,944 bytes gzipped). Small weights are pruned as far as GSD dev UAS allows (a drop of at most 0.2 points), and further when that is needed to keep the file under 1 MB; this model needed the second step.

> [!NOTE]
> Numbers published for 0.2.0 and earlier (GSD test UAS 83.31%, boundary F1 87.15%, end-to-end F1 42.83%) were measured on different sentences and against a different gold: sentences with a bunsetsu boundary inside a kuromoji token were left out of UAS and boundary F1 (507 of 543 on GSD test), and coordination pointed left, which the parser can never produce. They are not comparable with the numbers here. Measured on the gold used here, the 0.2.0 model scores 83.24% UAS and 43.74% end-to-end F1 on GSD test.

### Gold conversion

The treebanks annotate dependencies between words, with word boundaries that are not kuromoji's. `train/corpus.ts` turns each sentence into bunsetsu over kuromoji tokens in three steps:

1. **Words to bunsetsu** (`train/gold.ts`). A word with `BunsetuBILabel=B` starts a bunsetsu, and the one word whose head lies outside the bunsetsu gives the bunsetsu its head.
2. **Coordination in right-headed form** (`train/gold.ts`). UD attaches every later conjunct to the first one with `conj`, an arc that points left. Following the Kyoto corpus and CaboCha, each conjunct is made to depend on the next one, and the last conjunct takes the head the first one had: for conjuncts `a`, `b`, `c` with outside head `h`, the arcs become `a → b`, `b → c`, `c → h`. The arcs between conjuncts are recorded with the dependency type `P` and all others with `D`; the parser does not predict the type.
3. **Merging onto kuromoji tokens** (`train/align.ts`). Where a gold bunsetsu boundary falls inside a kuromoji token, the bunsetsu it separates are merged, up to the next boundary that is a token boundary. The merged bunsetsu takes the head of its later part.

A sentence whose converted tree still breaks a constraint of the parser (a head to the left, crossing dependencies, or a root that is not the last bunsetsu; `validateParse`) is left out of training and of evaluation.

| File | Sentences used | Bunsetsu merged | Left out |
|---|---|---|---|
| GSD train | 7,024 of 7,050 | 395 of 57,215 (0.69%), in 374 sentences | 26: crossing dependencies 23, a head to the left 3 |
| GSD dev | 506 of 507 | 31 of 4,185 (0.74%), in 30 sentences | 1: crossing dependencies |
| GSD test | 542 of 543 | 36 of 4,566 (0.79%), in 36 sentences | 1: crossing dependencies |
| PUD | 993 of 1,000 | 49 of 9,962 (0.49%), in 48 sentences | 7: crossing dependencies 5, a head to the left 1, a bunsetsu that is not a single subtree 1 |

- Every sentence that is used passes `validateParse`, so every gold dependency can be produced by the parser.
- Before this conversion, 374 GSD train sentences were dropped for misalignment and 442 more for a head to the left, leaving 6,234 for training.
- `P` marks 495 of the 49,770 dependencies in GSD train. It covers what GSD annotates as `conj`, which is mostly coordination with と; coordination with や is annotated as `nmod` and stays `D`.
- `npx tsx train/build-production-model.ts` prints these counts for each file.

## Accuracy

| Dataset | UAS (head accuracy, root excluded) | Bunsetsu boundary F1 |
|---|---|---|
| GSD test | **83.87%** | 87.02% (P=84.48% / R=89.72%) |
| PUD (out-of-domain) | **83.04%** | 89.74% (P=86.28% / R=93.48%) |

> [!IMPORTANT]
> UAS is measured against gold bunsetsu segmentation, i.e. it is the accuracy of the attachment parser alone. Boundary F1 is a separate metric for the chunker. End-to-end accuracy (automatic chunking followed by parsing) is lower than either number, since it compounds both error sources.

### End-to-end accuracy

What a caller of `parse()` gets: the raw text is tokenized, chunked automatically, and parsed, and the result is compared with gold by character offset.

| Dataset | Sentences | Precision | Recall | F1 |
|---|---|---|---|---|
| GSD test | 542 | 43.13% | 45.80% | **44.43%** |
| PUD (out-of-domain) | 993 | 44.59% | 48.31% | **46.38%** |

- A predicted dependency is correct when its dependent span and its head span both equal gold bunsetsu spans, and the gold dependent attaches to that gold head.
- Precision is correct dependencies over predicted non-root bunsetsu; recall is correct dependencies over gold non-root bunsetsu.
- Gold is the converted gold, on the same sentences as UAS and boundary F1.

The number is far below UAS because one dependency needs two exactly matching spans: 70% of predicted bunsetsu on GSD test match a gold span exactly, and both ends match for 50% of predicted dependencies. Boundary F1 looks higher because it scores each boundary on its own.

## Speed

| Stage | Throughput | Per sentence |
|---|---|---|
| `parse()` end-to-end (tokenize + chunk + decode) | **10,864 ± 600 sent/s** (250,354 tok/s) | 0.092 ms |
| Attachment decoding only (`decodeShiftReduce`) | 48,043 ± 5,812 sent/s (1,105,477 tok/s) | 0.021 ms |

> [!NOTE]
> These figures were taken while other jobs were running on the machine (load average about 9), so they are lower and noisier than the machine's idle speed. The figures for 0.2.0 (13,317 and 54,795 sent/s) were taken on an idle machine and on 507 sentences; the difference between the two says nothing about the model.

Decoding accounts for roughly a quarter of end-to-end time; the rest is kuromoji's morphological analysis. Making the model heavier is therefore comparatively cheap in wall-clock terms.

Measurement conventions:

- One run is a single pass over the GSD test sentences that are used (542 sentences / 12,572 tokens). One invocation of `train/evaluate.ts` does 10 runs and prints their mean. Reported figures are the mean over 5 invocations, with the sample standard deviation of the 5 invocation means; between invocations on one machine the mean moves by several percent, and sometimes by more than 10%.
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

- One row each for GSD dev, GSD test, and PUD: the sentence counts (used / in the file; see [Gold conversion](#gold-conversion)), UAS, boundary precision, recall, and F1, and end-to-end precision, recall, and F1.
- Below it, the model size raw and gzipped, and sentences per second for attachment decoding alone and end to end (the mean of 10 runs on GSD test, measured as in [Speed](#speed)), with the CPU and the Node.js version.
- `bench/baseline.json` is the `--json` output for the `model/model.json` on `main`. With `--compare`, differences are in points for accuracy, bytes for size, and percent for speed.
- Accuracy and size are deterministic. Speed is not: it can move by more than 10% between invocations on one machine, and its difference is left out when the baseline was measured on a different CPU.

Where the table is attached is in [CONTRIBUTING.md](../CONTRIBUTING.md#benchmark-results).

## How trustworthy is `probability`?

`probability` comes from fitting Platt scaling (a sigmoid) to pairs of `|score|` and decision correctness. The discriminative power of `|score|` itself is AUROC 0.83 (dev set, non-forced decisions) — strong enough for practical thresholding.

Calibration quality (dev set, predicted probability vs. observed accuracy per bin):

![Reliability diagram: predicted probability vs. observed accuracy](./assets/reliability.svg)

| Predicted | Count | Mean predicted | Observed accuracy |
|---|---|---|---|
| 50–60% | 226 | 57.6% | 60.2% |
| 60–70% | 472 | 65.2% | 66.3% |
| 70–80% | 528 | 75.2% | 72.5% |
| 80–90% | 794 | 85.3% | 84.8% |
| 90–100% | 1,621 | 95.3% | 95.7% |

Brier score: 0.1187 (all arcs). Forced merges (`forced=true`, ~35% of all attachments) have a similar error rate to classifier decisions (17.5% vs. 15.3%), so the same calibration is applied to both.

The diagram is regenerated with `npx tsx train/generate-reliability-svg.ts`.
