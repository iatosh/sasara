# Evaluation

**English** | [日本語](./evaluation.ja.md)

## Dataset and conventions

Trained on UD_Japanese-GSD (7,050 training sentences), evaluated on the GSD test set and on UD_Japanese-PUD (an out-of-domain parallel corpus of news and Wikipedia text).

UAS and boundary F1 need the gold bunsetsu boundaries to fall on kuromoji token boundaries, so sentences whose tokenization is inconsistent with kuromoji are excluded from them (507 of 543 GSD test sentences; 951 of 1,000 PUD sentences). End-to-end accuracy compares character spans and uses every sentence. The trained `model.json` is 349,745 bytes (167,845 bytes gzipped): a table of 2^18 Int8 weights, base64-encoded.

## Accuracy

| Dataset | UAS (head accuracy, root excluded) | Bunsetsu boundary F1 |
|---|---|---|
| GSD test | **85.16%** | 87.15% (P=84.71% / R=89.74%) |
| PUD (out-of-domain) | **84.08%** | 89.77% (P=86.30% / R=93.52%) |

> [!IMPORTANT]
> UAS is measured against gold bunsetsu segmentation, i.e. it is the accuracy of the attachment parser alone. Boundary F1 is a separate metric for the chunker. End-to-end accuracy (automatic chunking followed by parsing) is lower than either number, since it compounds both error sources.

### End-to-end accuracy

What a caller of `parse()` gets: the raw text is tokenized, chunked automatically, and parsed, and the result is compared with gold by character offset.

| Dataset | Sentences | Precision | Recall | F1 |
|---|---|---|---|---|
| GSD test | 543 | 42.63% | 44.84% | **43.71%** |
| PUD (out-of-domain) | 999 | 43.98% | 47.42% | **45.64%** |

- A predicted dependency is correct when its dependent span and its head span both equal gold bunsetsu spans, and the gold dependent attaches to that gold head.
- Precision is correct dependencies over predicted non-root bunsetsu; recall is correct dependencies over gold non-root bunsetsu.
- One PUD sentence is skipped because its gold bunsetsu do not form single subtrees.

The number is far below UAS because one dependency needs two exactly matching spans: 70% of predicted bunsetsu on GSD test match a gold span exactly, and both ends match for 49% of predicted dependencies. Boundary F1 looks higher because it scores each boundary on its own, on the aligned sentences only.

## Speed

| Stage | Throughput | Per sentence |
|---|---|---|
| `parse()` end-to-end (tokenize + chunk + decode) | **13,259 ± 586 sent/s** (299,647 tok/s) | 0.076 ms |
| Attachment decoding only (`decodeShiftReduce`) | 34,182 ± 655 sent/s (773,656 tok/s) | 0.029 ms |

Decoding accounts for roughly 40% of end-to-end time; the rest is kuromoji's morphological analysis. Scoring every pair of features made decoding alone about 35% slower than the model of 0.2.0 (54,795 sent/s); end to end the difference is inside the measurement noise.

The figures above are one invocation, measured while other jobs were running on the machine; treat them as approximate.

Measurement conventions:

- One run is a single pass over the whole GSD test set (507 sentences / 11,479 tokens). One invocation of `train/evaluate.ts` does 10 runs and prints their mean. Reported figures are one invocation, with the sample standard deviation of its 10 runs; between invocations on one machine the mean moves by several percent, and sometimes by more than 10%.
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

`probability` comes from fitting Platt scaling (a sigmoid) to pairs of `|score|` and decision correctness. The discriminative power of `|score|` itself is AUROC 0.83 (dev set, non-forced decisions) — strong enough for practical thresholding.

Calibration quality (dev set, predicted probability vs. observed accuracy per bin):

![Reliability diagram: predicted probability vs. observed accuracy](./assets/reliability.svg)

| Predicted | Count | Mean predicted | Observed accuracy |
|---|---|---|---|
| 50–60% | 29 | 59.6% | 65.5% |
| 60–70% | 447 | 65.2% | 63.8% |
| 70–80% | 495 | 75.3% | 75.8% |
| 80–90% | 711 | 85.4% | 84.4% |
| 90–100% | 1,651 | 95.3% | 95.9% |

Brier score: 0.1076 (all arcs). Forced merges (`forced=true`, ~34% of all attachments) have nearly the same error rate as classifier decisions (12.7% vs. 14.9%), so the same calibration is applied to both.

The diagram is regenerated with `npx tsx train/generate-reliability-svg.ts`.

## Experiments on features, decoder, and weight storage (#4)

Reproduce with `npx tsx train/ablation-features.ts <configuration>...`. Each configuration was trained with seeds 1, 2, and 3 and compared by the mean and range of UAS on GSD dev (gold bunsetsu boundaries). Decisions used dev only. The script on `main` runs the adopted parts (`next`, `pairs`, `hash<bits>`); the dropped configurations are reproducible on branch `issue-4-dropped-experiments`. The numbers are on the gold data from before #14.

| Configuration | GSD dev UAS, mean [min–max] | Non-zero weights | Model bytes |
|---|---|---|---|
| Features of 0.2.0 (reference) | 83.65 [83.44–83.92] | 16,705 | 670,446 |
| between (bunsetsu in between) | 83.73 [83.44–84.07] | 18,795 | 760,503 |
| lexical (basic form, POS subcategory) | 83.98 [83.80–84.19] | 31,620 | 1,165,091 |
| next candidate | 84.85 [84.67–84.97] | 24,000 | 980,060 |
| conjunctions (three templates) | 83.28 [82.99–83.65] | 27,953 | 1,170,737 |
| The four groups together | 84.74 [84.58–84.85] | 26,541 | 1,005,045 |
| Every pair of first-order features | 85.33 [85.27–85.42] | 153,704 | 7,493,158 |
| All pairs + next candidate | 85.82 [85.63–85.99] | 191,570 | 9,420,646 |
| All pairs + the four groups | 85.97 [85.81–86.11] | 183,710 | 8,756,298 |
| Candidate ranking, features of 0.2.0 | 79.84 [79.72–79.96] | 22,974 | 1,020,458 |
| Candidate ranking, all pairs + the four groups | 85.81 [85.42–86.26] | 1,110,347 | 53,670,986 |
| Hashed 2^16, features of 0.2.0 | 83.56 [83.38–83.77] | 21,064 | 65,648 |
| Hashed 2^18, features of 0.2.0 | 83.56 [83.53–83.59] | 22,637 | 262,256 |
| Hashed 2^16, all pairs + next candidate | 85.59 [85.39–85.75] | 61,360 | 65,684 |
| **Hashed 2^18, all pairs + next candidate (adopted)** | 85.80 [85.51–86.02] | 192,047 | 262,291 |

- **Adopted**: the next-candidate features, every pair of first-order features, and a hashed table of 2^18 Int8 weights. Each of the two feature changes raised dev by more than the range between seeds on its own. As string-keyed JSON the pairs take 6 to 25 MB, over the 1 MB budget; hashed, they fit in 262 KB (350 KB as base64 JSON) at the same accuracy.
- **Dropped**: between, lexical, and conjunctions. Alone, and on top of "all pairs + next candidate", their difference on dev is inside the range between seeds.
- **Dropped**: the candidate-ranking decoder. With the features of 0.2.0 it is 3.8 points below shift-reduce, and with all pairs it is still not ahead. The features of 0.2.0 were written for the binary decision and have almost nothing that ties the dependent to the distance of the candidate; in a ranking update, features of the dependent alone also cancel out.
- A table of 2^16 is 0.2 lower on dev than 2^18, again inside the range between seeds. 2^18 was taken because it is the closer of the two to the string-keyed model.
