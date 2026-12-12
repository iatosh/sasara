# Evaluation

**English** | [日本語](./evaluation.ja.md)

## Dataset and conventions

Trained on UD_Japanese-GSD (7,024 of its 7,050 training sentences), evaluated on the GSD test set (542 of 543 sentences) and on UD_Japanese-PUD (an out-of-domain parallel corpus of news and Wikipedia text; 993 of 1,000 sentences).

Training and every score below read the same gold, converted from the treebank as described in [Gold conversion](#gold-conversion). The trained `model.json` is 461,765 bytes (214,891 bytes gzipped): the parser weights as a table of 2^18 Int8 values, base64-encoded, and 112,034 bytes of chunker weights.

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
| GSD test | **85.81%** | 98.45% (P=98.29% / R=98.61%) |
| PUD (out-of-domain) | **85.67%** | 98.89% (P=98.72% / R=99.07%) |

> [!IMPORTANT]
> UAS is measured against gold bunsetsu segmentation, i.e. it is the accuracy of the attachment parser alone. Boundary F1 is a separate metric for the default chunker (see [Chunker](#chunker)). End-to-end accuracy (automatic chunking followed by parsing) is lower than either number, since it compounds both error sources.

### End-to-end accuracy

What a caller of `parse()` gets: the raw text is tokenized, chunked automatically, and parsed, and the result is compared with gold by character offset.

| Dataset | Sentences | Precision | Recall | F1 |
|---|---|---|---|---|
| GSD test | 542 | 80.38% | 80.64% | **80.51%** |
| PUD (out-of-domain) | 993 | 82.51% | 82.81% | **82.66%** |

- A predicted dependency is correct when its dependent span and its head span both equal gold bunsetsu spans, and the gold dependent attaches to that gold head.
- Precision is correct dependencies over predicted non-root bunsetsu; recall is correct dependencies over gold non-root bunsetsu.
- Gold is the converted gold, on the same sentences as UAS and boundary F1.

The number is below UAS because one dependency needs two exactly matching spans: 96% of predicted bunsetsu on GSD test match a gold span exactly, and both ends match for 93% of predicted dependencies. Boundary F1 looks higher because it scores each boundary on its own.

## Chunker

Two chunkers were compared on GSD dev (issue #2). The parser weights are the same in every row, so the end-to-end column shows what the chunker alone changes.

| Chunker | Boundary F1 | End-to-end F1 | Added to the model |
|---|---|---|---|
| Rules of 0.2.0 (independent words start a bunsetsu) | 87.87% | 46.70% | 0 |
| Rules (`chunk()`) | 97.94% | 78.07% | 0 |
| Learned boundary classifier, seeds 1, 2, 3: mean [min-max] | 98.43% [98.41-98.45] | 78.69% [78.52-78.83] | 97,572 bytes [65,952-128,043] |
| Learned boundary classifier with the rule decision as a feature: mean [min-max] | **98.63%** [98.61-98.67] | **79.69%** [79.47-79.87] | 78,154 bytes [56,892-112,034] |

- **Rules** are the eight rules in [algorithm.md](./algorithm.md#chunking). They are deterministic and add nothing to the model. `npx tsx train/ablation-chunker.ts` prints what each rule contributes.
- **The learned chunker** is an averaged perceptron that decides, for each token, whether it starts a bunsetsu. `npx tsx train/train-chunker.ts` trains it with three seeds and prints the comparison.
- **The default is the learned chunker with the rule feature.** It beats the rules, and the classifier without the rule feature, by more than the range between seeds on both metrics, and the model stays under 1 MB. `loadParser()` and `parse()` use it whenever the model has a `chunker` key, which the bundled model does (seed 1: 112,034 bytes). `loadParser({ chunker: 'rules' })` chunks with the rules instead. The exported `chunk()` is always the rules.

On the other datasets, which played no part in the choice:

| Dataset | Rules: boundary F1 | Rules: end-to-end F1 | Default: boundary F1 | Default: end-to-end F1 |
|---|---|---|---|---|
| GSD test | 97.67% | 76.20% | 98.45% | 78.95% |
| PUD (out-of-domain) | 98.24% | 78.03% | 98.89% | 80.12% |

## Speed

| Stage | Throughput | Per sentence |
|---|---|---|
| `parse()` end-to-end (tokenize + chunk + decode) | **9,560 ± 400 sent/s** (220,900 tok/s) | 0.105 ms |
| Attachment decoding only (`decodeShiftReduce`) | 32,564 ± 855 sent/s (754,184 tok/s) | 0.031 ms |

Decoding accounts for roughly 30% of end-to-end time; the rest is kuromoji's morphological analysis and the boundary classifier. Scoring every pair of features makes decoding alone about 40% slower than the model of 0.3.0, measured in the same session with the two alternating (55,084 ± 1,325 sent/s); end to end the cost is about 9% (10,492 ± 228 sent/s, 0.095 ms).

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
- The boundary and end-to-end columns use the chunker `loadParser()` would use for that model: its `chunker` weights if it has them, the rules otherwise.
- `bench/baseline.json` is the `--json` output for the `model/model.json` on `main`. With `--compare`, differences are in points for accuracy, bytes for size, and percent for speed.
- Accuracy and size are deterministic. Speed is not: it can move by more than 10% between invocations on one machine, and its difference is left out when the baseline was measured on a different CPU.

Where the table is attached is in [CONTRIBUTING.md](../CONTRIBUTING.md#benchmark-results).

## Error breakdown

`npx tsx train/error-breakdown.ts` prints where the errors are on GSD dev: attachment errors on gold boundaries, and the wrong boundaries of the [default chunker](#chunker). It reads GSD dev only, because dev is where choices are made. `--model path/to/model.json` breaks down another model.

GSD dev: 506 sentences used of 507, after the [gold conversion](#gold-conversion). 3641 non-root bunsetsu, 479 attachment errors (UAS 86.84%). The totals are the GSD dev row of the [benchmark](#benchmark).

How a dependent is classified: by its last non-symbol token, taking the first class that matches in the row order of the table.

- Case particle: 助詞 with `pos_detail_1` 格助詞, by surface. Topic particle: 係助詞. の: 連体化.
- Adnominal clause: a verb, adjective, or auxiliary in 基本形, or the auxiliary た, when the next bunsetsu is headed by a noun.
- Renyō form: a verb, adjective, or auxiliary whose `conjugated_form` starts with 連用, or the particle て or で after one of them.
- Parallel: the particles と, や, か that are not case particles, or a noun directly followed by 読点.

What stands out:

- **Attachment.** は alone is 14% of the errors (error rate 21.8%), and parallel structures have the highest error rate of any class (32.8%). を, に, と, の, and adnominal clauses are below 8%. The error rate is 5.8% when the gold head is the next bunsetsu and 21 to 36% beyond; at distance 6 or more, 92% of the errors attach too near. With the features of 0.3.0 there were 584 errors; every class above improved, は from 27.3% and parallel from 39.4%. No gold head is to the left: the gold conversion leaves out the sentences the decoder cannot produce.
- **Extra boundaries.** 49 are left, with no dominant pattern. The largest group is a compound that starts with the 連用 form of a verb (取り調べ｜段階, 付きまとい｜行為), 9 in all.
- **Missing boundaries.** 51 are left, most of them between two nouns that gold puts in different bunsetsu (全員｜起立して, 2度｜ワールドシリーズを).
- **What the default chunker removed.** With the rules of 0.2.0 there were 559 extra and 350 missing boundaries: half of the extra ones were a サ変 noun followed by する, and the rest were mostly brackets, 非自立 nouns, and half-width punctuation that kuromoji tags as a noun. A bunsetsu that ends in a half-width comma is still classified by its comma, into "other".

### Attachment errors by class of the dependent

| Class | Count | Errors | Error rate | Share of errors |
|---|---|---|---|---|
| case particle が | 260 | 29 | 11.15% | 6.05% |
| case particle を | 326 | 9 | 2.76% | 1.88% |
| case particle に | 268 | 17 | 6.34% | 3.55% |
| case particle で | 115 | 19 | 16.52% | 3.97% |
| case particle と | 124 | 6 | 4.84% | 1.25% |
| case particle から | 58 | 11 | 18.97% | 2.30% |
| case particle より | 4 | 1 | 25.00% | 0.21% |
| case particle へ | 6 | 0 | 0.00% | 0.00% |
| case particle (other) | 112 | 19 | 16.96% | 3.97% |
| topic particle は | 308 | 67 | 21.75% | 13.99% |
| topic particle も | 108 | 21 | 19.44% | 4.38% |
| topic particle (other) | 4 | 1 | 25.00% | 0.21% |
| の (adnominal) | 574 | 20 | 3.48% | 4.18% |
| adnominal clause | 316 | 23 | 7.28% | 4.80% |
| renyō form | 222 | 47 | 21.17% | 9.81% |
| parallel | 198 | 65 | 32.83% | 13.57% |
| other | 638 | 124 | 19.44% | 25.89% |
| **total** | 3641 | 479 | 13.16% | 100.00% |

### Class "other" by the POS of its last non-symbol token

| Last non-symbol token | Count | Errors | Error rate | Share of errors |
|---|---|---|---|---|
| 助詞-接続助詞 | 83 | 25 | 30.12% | 20.16% |
| 名詞-サ変接続 | 83 | 25 | 30.12% | 20.16% |
| 助動詞 | 78 | 6 | 7.69% | 4.84% |
| 連体詞 | 63 | 0 | 0.00% | 0.00% |
| 副詞-一般 | 59 | 14 | 23.73% | 11.29% |
| 接続詞 | 48 | 4 | 8.33% | 3.23% |
| 助詞-副詞化 | 42 | 7 | 16.67% | 5.65% |
| 副詞-助詞類接続 | 39 | 8 | 20.51% | 6.45% |
| 助詞-副助詞 | 35 | 10 | 28.57% | 8.06% |
| 名詞-一般 | 25 | 6 | 24.00% | 4.84% |
| 名詞-副詞可能 | 24 | 7 | 29.17% | 5.65% |
| 名詞-非自立 | 19 | 4 | 21.05% | 3.23% |
| 名詞-接尾 | 19 | 4 | 21.05% | 3.23% |
| 動詞-自立 | 5 | 1 | 20.00% | 0.81% |
| 名詞-形容動詞語幹 | 3 | 0 | 0.00% | 0.00% |
| 接頭詞-名詞接続 | 3 | 1 | 33.33% | 0.81% |
| 助詞-並立助詞 | 2 | 0 | 0.00% | 0.00% |
| 感動詞 | 2 | 0 | 0.00% | 0.00% |
| 名詞-固有名詞 | 2 | 1 | 50.00% | 0.81% |
| 形容詞-自立 | 2 | 0 | 0.00% | 0.00% |
| 記号-一般 | 1 | 0 | 0.00% | 0.00% |
| 名詞-数 | 1 | 1 | 100.00% | 0.81% |
| **total** | 638 | 124 | 19.44% | 100.00% |

### Attachment errors by gold distance

| Gold distance | Count | Errors | Error rate | Share of errors |
|---|---|---|---|---|
| 1 | 2334 | 136 | 5.83% | 28.39% |
| 2 | 488 | 104 | 21.31% | 21.71% |
| 3-5 | 568 | 148 | 26.06% | 30.90% |
| 6+ | 251 | 91 | 36.25% | 19.00% |
| **total** | 3641 | 479 | 13.16% | 100.00% |

### Attachment errors by kind of decision

| Decision | Count | Errors | Error rate | Share of errors |
|---|---|---|---|---|
| classifier | 2449 | 341 | 13.92% | 71.19% |
| forced | 1192 | 138 | 11.58% | 28.81% |
| **total** | 3641 | 479 | 13.16% | 100.00% |

### Direction of the errors

| Class | Errors | Predicted nearer | Predicted farther | Not comparable |
|---|---|---|---|---|
| case particle が | 29 | 16 (55.17%) | 13 (44.83%) | 0 (0.00%) |
| case particle を | 9 | 3 (33.33%) | 6 (66.67%) | 0 (0.00%) |
| case particle に | 17 | 5 (29.41%) | 12 (70.59%) | 0 (0.00%) |
| case particle で | 19 | 8 (42.11%) | 11 (57.89%) | 0 (0.00%) |
| case particle と | 6 | 4 (66.67%) | 2 (33.33%) | 0 (0.00%) |
| case particle から | 11 | 3 (27.27%) | 8 (72.73%) | 0 (0.00%) |
| case particle より | 1 | 0 (0.00%) | 1 (100.00%) | 0 (0.00%) |
| case particle (other) | 19 | 9 (47.37%) | 10 (52.63%) | 0 (0.00%) |
| topic particle は | 67 | 30 (44.78%) | 37 (55.22%) | 0 (0.00%) |
| topic particle も | 21 | 11 (52.38%) | 10 (47.62%) | 0 (0.00%) |
| topic particle (other) | 1 | 1 (100.00%) | 0 (0.00%) | 0 (0.00%) |
| の (adnominal) | 20 | 19 (95.00%) | 1 (5.00%) | 0 (0.00%) |
| adnominal clause | 23 | 19 (82.61%) | 4 (17.39%) | 0 (0.00%) |
| renyō form | 47 | 21 (44.68%) | 26 (55.32%) | 0 (0.00%) |
| parallel | 65 | 30 (46.15%) | 35 (53.85%) | 0 (0.00%) |
| other | 124 | 57 (45.97%) | 67 (54.03%) | 0 (0.00%) |
| **total** | 479 | 236 (49.27%) | 243 (50.73%) | 0 (0.00%) |

| Gold distance | Errors | Predicted nearer | Predicted farther | Not comparable |
|---|---|---|---|---|
| 1 | 136 | 0 (0.00%) | 136 (100.00%) | 0 (0.00%) |
| 2 | 104 | 69 (66.35%) | 35 (33.65%) | 0 (0.00%) |
| 3-5 | 148 | 83 (56.08%) | 65 (43.92%) | 0 (0.00%) |
| 6+ | 91 | 84 (92.31%) | 7 (7.69%) | 0 (0.00%) |
| **total** | 479 | 236 (49.27%) | 243 (50.73%) | 0 (0.00%) |

| Decision | Errors | Predicted nearer | Predicted farther | Not comparable |
|---|---|---|---|---|
| classifier | 341 | 236 (69.21%) | 105 (30.79%) | 0 (0.00%) |
| forced | 138 | 0 (0.00%) | 138 (100.00%) | 0 (0.00%) |
| **total** | 479 | 236 (49.27%) | 243 (50.73%) | 0 (0.00%) |

### Extra boundaries (49; the chunker splits where gold does not)

3590 boundaries are correct, 49 are extra, 51 are missing (precision 98.65%, recall 98.60%). `｜` marks the wrong boundary inside a gold bunsetsu.

| # | Token before / token after | Count | Share | Examples |
|---|---|---|---|---|
| 1 | 動詞-自立 / 名詞-一般 | 6 | 12.24% | 取り調べ｜段階では、 い｜なべ市、 早押し｜テーブルを |
| 2 | 名詞-副詞可能 / 名詞-サ変接続 | 4 | 8.16% | 一部｜経営陣も、 直接｜干渉に、 一斉｜捜索する |
| 3 | 動詞-自立 / 名詞-サ変接続 | 3 | 6.12% | 付きまとい｜行為を、 異なり｜上下黒の、 渦巻き｜カールに |
| 4 | 副詞-一般 / 動詞-自立 | 3 | 6.12% | 早｜押しテーブルを、 早｜押しボタンの、 こじんまり｜した、 |
| 5 | 助詞-格助詞 / 動詞-自立 | 3 | 6.12% | 得ているに｜過ぎず、、 洗脳されているに｜過ぎないと、 長きに｜亘って |
| 6 | 名詞-サ変接続 / 形容詞-自立 | 2 | 4.08% | 話｜やすかったです。、 慶｜良間を |
| 7 | 動詞-自立 / 名詞-非自立 | 2 | 4.08% | 確認する｜うえでも、 なりつつある｜程 |
| 8 | 助詞-副助詞 / 動詞-自立 | 2 | 4.08% | ほど｜なくして、 車載客船でも｜あった。 |
| 9 | 助詞-格助詞 / 名詞-一般 | 1 | 2.04% | 情報を｜手に |
| 10 | 助動詞 / 名詞-一般 | 1 | 2.04% | ぬ｜ーとぴあの |
| 11 | 助詞-並立助詞 / 名詞-固有名詞 | 1 | 2.04% | ぬーと｜ぴあの |
| 12 | 助詞-接続助詞 / 形容詞-非自立 | 1 | 2.04% | つぶれれば｜良いと |
| 13 | 名詞-非自立 / 名詞-数 | 1 | 2.04% | 10回線以上｜299回線以下が |
| 14 | 名詞-サ変接続 / 接頭詞-名詞接続 | 1 | 2.04% | 日本トンデモ｜本大賞は, |
| 15 | 副詞-助詞類接続 / 名詞-一般 | 1 | 2.04% | ニコニコ｜生放送の |
| 16 | 名詞-副詞可能 / 名詞-数 | 1 | 2.04% | 終日｜5割引。 |
| 17 | 助詞-格助詞 / 名詞-副詞可能 | 1 | 2.04% | オートロックシステムを｜はじめ、 |
| 18 | 名詞-サ変接続 / 動詞-自立 | 1 | 2.04% | 応援｜いただきますよう, |
| 19 | 名詞-サ変接続 / 接頭詞-数接続 | 1 | 2.04% | 台湾守備混成｜第2旅団長を |
| 20 | 助詞-連体化 / 名詞-一般 | 1 | 2.04% | 被害者の｜会の |

### Missing boundaries (51; gold splits where the chunker does not)

`｜` marks the missing boundary inside a bunsetsu of the chunker.

| # | Token before / token after | Count | Share | Examples |
|---|---|---|---|---|
| 1 | 名詞-一般 / 名詞-一般 | 3 | 5.88% | 方舟｜伝説である。、 九州大学大学院｜法学研究院准教授を、 娘｜マルガレーテと |
| 2 | 名詞-一般 / 名詞-サ変接続 | 3 | 5.88% | 全員｜起立して、 期間｜運用された、 本紙｜<沖縄知事選 |
| 3 | 名詞-接尾 / 名詞-一般 | 3 | 5.88% | 2度｜ワールドシリーズを、 シーズン終了後｜球団社長の、 案内役｜スカイ・フェアリーズを |
| 4 | 名詞-接尾 / 名詞-固有名詞 | 2 | 3.92% | 藤原町｜坂本-同市、 藤原町｜下野尻を |
| 5 | 接頭詞-名詞接続 / 名詞-固有名詞 | 2 | 3.92% | 子｜テルサンドロスは、 今｜上大岡に |
| 6 | 記号-一般 / 名詞-固有名詞 | 2 | 3.92% | ※｜GI昇格後の、 通称・｜但馬、 |
| 7 | 名詞-一般 / 名詞-固有名詞 | 1 | 1.96% | 都市｜エル・ドラードを |
| 8 | 名詞-接尾 / 名詞-形容動詞語幹 | 1 | 1.96% | 東京貝類同好会｜名誉会長を |
| 9 | 名詞-サ変接続 / 名詞-一般 | 1 | 1.96% | 藤原町坂本-｜同市 |
| 10 | 名詞-副詞可能 / 名詞-副詞可能 | 1 | 1.96% | 殆ど｜全ての |
| 11 | 名詞-一般 / 動詞-自立 | 1 | 1.96% | -1dB｜絞っているので、 |
| 12 | 名詞-一般 / 名詞-接尾 | 1 | 1.96% | 罪状｜共々取り消しと |
| 13 | 記号-一般 / 名詞-一般 | 1 | 1.96% | 罪状共々｜取り消しと |
| 14 | 助詞-接続助詞 / 動詞-非自立 | 1 | 1.96% | あって｜来ている! |
| 15 | 記号-句点 / 名詞-一般 | 1 | 1.96% | ございました。｜部下は |
| 16 | 名詞-形容動詞語幹 / 名詞-サ変接続 | 1 | 1.96% | 無事｜合格し、 |
| 17 | 動詞-自立 / 助詞-接続助詞 | 1 | 1.96% | 試読も｜できます! |
| 18 | 名詞-一般 / 名詞-数 | 1 | 1.96% | あと｜6日に |
| 19 | 助詞-係助詞 / 形容詞-自立 | 1 | 1.96% | それほどでも｜なく、 |
| 20 | 名詞-一般 / 形容詞-自立 | 1 | 1.96% | 雰囲気｜良かったです。 |

## How trustworthy is `probability`?

`probability` comes from fitting Platt scaling (a sigmoid) to pairs of `|score|` and decision correctness. The discriminative power of `|score|` itself is AUROC 0.85 (dev set, non-forced decisions) — strong enough for practical thresholding.

Calibration quality (dev set, predicted probability vs. observed accuracy per bin):

![Reliability diagram: predicted probability vs. observed accuracy](./assets/reliability.svg)

| Predicted | Count | Mean predicted | Observed accuracy |
|---|---|---|---|
| 50–60% | 92 | 59.0% | 63.0% |
| 60–70% | 431 | 64.7% | 65.2% |
| 70–80% | 451 | 75.2% | 76.3% |
| 80–90% | 694 | 85.5% | 82.9% |
| 90–100% | 1,973 | 96.1% | 96.5% |

Brier score: 0.1001 (all arcs). Forced merges (`forced=true`, ~33% of all attachments) have a similar error rate to classifier decisions (11.6% vs. 13.9%), so the same calibration is applied to both.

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

On the converted gold, with the configurations the script on `main` can run:

| Configuration | GSD dev UAS, mean [min–max] | Non-zero weights | Model bytes |
|---|---|---|---|
| Features of 0.3.0 (reference) | 84.03 [83.82–84.15] | 18,895 | 767,062 |
| next candidate | 85.42 [85.33–85.53] | 26,005 | 1,067,032 |
| Every pair of first-order features | 86.19 [86.02–86.29] | 284,184 | 13,892,337 |
| All pairs + next candidate | 86.83 [86.46–87.28] | 291,755 | 14,381,488 |
| **Hashed 2^18, all pairs + next candidate (adopted)** | 86.71 [86.43–86.84] | 202,976 | 262,267 |

The order and the sizes of the differences are the same as before the conversion, so the choices stand. The dropped configurations were not run again.

- **Adopted**: the next-candidate features, every pair of first-order features, and a hashed table of 2^18 Int8 weights. Each of the two feature changes raised dev by more than the range between seeds on its own. As string-keyed JSON the pairs take 6 to 25 MB, over the 1 MB budget; hashed, they fit in 262 KB (350 KB as base64 JSON) at the same accuracy.
- **Dropped**: between, lexical, and conjunctions. Alone, and on top of "all pairs + next candidate", their difference on dev is inside the range between seeds.
- **Dropped**: the candidate-ranking decoder. With the features of 0.2.0 it is 3.8 points below shift-reduce, and with all pairs it is still not ahead. The features of 0.2.0 were written for the binary decision and have almost nothing that ties the dependent to the distance of the candidate; in a ranking update, features of the dependent alone also cancel out.
- A table of 2^16 is 0.2 lower on dev than 2^18, again inside the range between seeds. 2^18 was taken because it is the closer of the two to the string-keyed model.
