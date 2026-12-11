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

## Error breakdown

`npx tsx train/error-breakdown.ts` prints where the errors are on GSD dev: attachment errors on gold boundaries, and the chunker's wrong boundaries. It reads GSD dev only, because dev is where choices are made. `--model path/to/model.json` breaks down another model.

GSD dev: 506 sentences used of 507, after the [gold conversion](#gold-conversion). 3641 non-root bunsetsu, 584 attachment errors (UAS 83.96%). The totals are the GSD dev row of the [benchmark](#benchmark).

How a dependent is classified: by its last non-symbol token, taking the first class that matches in the row order of the table.

- Case particle: 助詞 with `pos_detail_1` 格助詞, by surface. Topic particle: 係助詞. の: 連体化.
- Adnominal clause: a verb, adjective, or auxiliary in 基本形, or the auxiliary た, when the next bunsetsu is headed by a noun.
- Renyō form: a verb, adjective, or auxiliary whose `conjugated_form` starts with 連用, or the particle て or で after one of them.
- Parallel: the particles と, や, か that are not case particles, or a noun directly followed by 読点.

What stands out:

- **Attachment.** は alone is 14% of the errors (error rate 27.3%), and parallel structures have the highest error rate of any class (39.4%). を, に, と, の, and adnominal clauses are below 9%. The error rate is 7.2% when the gold head is the next bunsetsu and 27 to 41% beyond; at distance 6 or more, 83% of the errors attach too near. No gold head is to the left: the gold conversion leaves out the sentences the decoder cannot produce.
- **Extra boundaries.** Half of them (273 of 559) are one pattern: a サ変 noun followed by する or できる, which gold keeps in one bunsetsu. The word after an opening bracket (69) and the word after a middle dot, another general symbol, or a space (48) follow.
- **Missing boundaries.** 146 of 350 are a 非自立 noun (こと, もの, ため, …) that starts a bunsetsu in gold and never does in the chunker. An opening bracket glued to the preceding bunsetsu accounts for 64 more.
- **Half-width punctuation.** kuromoji tags half-width `,` `!` `?` as 名詞-サ変接続, so the chunker treats them as nouns: 70 extra and 63 missing boundaries. These are the 名詞-サ変接続 rows whose examples show `,` or `!`. Such a bunsetsu is also classified by its comma, into "other".

### Attachment errors by class of the dependent

| Class | Count | Errors | Error rate | Share of errors |
|---|---|---|---|---|
| case particle が | 260 | 42 | 16.15% | 7.19% |
| case particle を | 326 | 14 | 4.29% | 2.40% |
| case particle に | 268 | 17 | 6.34% | 2.91% |
| case particle で | 115 | 27 | 23.48% | 4.62% |
| case particle と | 124 | 8 | 6.45% | 1.37% |
| case particle から | 58 | 13 | 22.41% | 2.23% |
| case particle より | 4 | 1 | 25.00% | 0.17% |
| case particle へ | 6 | 0 | 0.00% | 0.00% |
| case particle (other) | 112 | 23 | 20.54% | 3.94% |
| topic particle は | 308 | 84 | 27.27% | 14.38% |
| topic particle も | 108 | 23 | 21.30% | 3.94% |
| topic particle (other) | 4 | 1 | 25.00% | 0.17% |
| の (adnominal) | 574 | 17 | 2.96% | 2.91% |
| adnominal clause | 316 | 26 | 8.23% | 4.45% |
| renyō form | 222 | 55 | 24.77% | 9.42% |
| parallel | 198 | 78 | 39.39% | 13.36% |
| other | 638 | 155 | 24.29% | 26.54% |
| **total** | 3641 | 584 | 16.04% | 100.00% |

### Class "other" by the POS of its last non-symbol token

| Last non-symbol token | Count | Errors | Error rate | Share of errors |
|---|---|---|---|---|
| 助詞-接続助詞 | 83 | 32 | 38.55% | 20.65% |
| 名詞-サ変接続 | 83 | 27 | 32.53% | 17.42% |
| 助動詞 | 78 | 7 | 8.97% | 4.52% |
| 連体詞 | 63 | 0 | 0.00% | 0.00% |
| 副詞-一般 | 59 | 21 | 35.59% | 13.55% |
| 接続詞 | 48 | 7 | 14.58% | 4.52% |
| 助詞-副詞化 | 42 | 7 | 16.67% | 4.52% |
| 副詞-助詞類接続 | 39 | 9 | 23.08% | 5.81% |
| 助詞-副助詞 | 35 | 10 | 28.57% | 6.45% |
| 名詞-一般 | 25 | 6 | 24.00% | 3.87% |
| 名詞-副詞可能 | 24 | 10 | 41.67% | 6.45% |
| 名詞-非自立 | 19 | 5 | 26.32% | 3.23% |
| 名詞-接尾 | 19 | 4 | 21.05% | 2.58% |
| 動詞-自立 | 5 | 1 | 20.00% | 0.65% |
| 名詞-形容動詞語幹 | 3 | 2 | 66.67% | 1.29% |
| 接頭詞-名詞接続 | 3 | 1 | 33.33% | 0.65% |
| 助詞-並立助詞 | 2 | 2 | 100.00% | 1.29% |
| 感動詞 | 2 | 0 | 0.00% | 0.00% |
| 名詞-固有名詞 | 2 | 2 | 100.00% | 1.29% |
| 形容詞-自立 | 2 | 0 | 0.00% | 0.00% |
| 記号-一般 | 1 | 1 | 100.00% | 0.65% |
| 名詞-数 | 1 | 1 | 100.00% | 0.65% |
| **total** | 638 | 155 | 24.29% | 100.00% |

### Attachment errors by gold distance

| Gold distance | Count | Errors | Error rate | Share of errors |
|---|---|---|---|---|
| 1 | 2334 | 168 | 7.20% | 28.77% |
| 2 | 488 | 134 | 27.46% | 22.95% |
| 3-5 | 568 | 180 | 31.69% | 30.82% |
| 6+ | 251 | 102 | 40.64% | 17.47% |
| **total** | 3641 | 584 | 16.04% | 100.00% |

### Attachment errors by kind of decision

| Decision | Count | Errors | Error rate | Share of errors |
|---|---|---|---|---|
| classifier | 2382 | 364 | 15.28% | 62.33% |
| forced | 1259 | 220 | 17.47% | 37.67% |
| **total** | 3641 | 584 | 16.04% | 100.00% |

### Direction of the errors

| Class | Errors | Predicted nearer | Predicted farther | Not comparable |
|---|---|---|---|---|
| case particle が | 42 | 17 (40.48%) | 25 (59.52%) | 0 (0.00%) |
| case particle を | 14 | 6 (42.86%) | 8 (57.14%) | 0 (0.00%) |
| case particle に | 17 | 2 (11.76%) | 15 (88.24%) | 0 (0.00%) |
| case particle で | 27 | 10 (37.04%) | 17 (62.96%) | 0 (0.00%) |
| case particle と | 8 | 5 (62.50%) | 3 (37.50%) | 0 (0.00%) |
| case particle から | 13 | 5 (38.46%) | 8 (61.54%) | 0 (0.00%) |
| case particle より | 1 | 0 (0.00%) | 1 (100.00%) | 0 (0.00%) |
| case particle (other) | 23 | 10 (43.48%) | 13 (56.52%) | 0 (0.00%) |
| topic particle は | 84 | 24 (28.57%) | 60 (71.43%) | 0 (0.00%) |
| topic particle も | 23 | 9 (39.13%) | 14 (60.87%) | 0 (0.00%) |
| topic particle (other) | 1 | 1 (100.00%) | 0 (0.00%) | 0 (0.00%) |
| の (adnominal) | 17 | 17 (100.00%) | 0 (0.00%) | 0 (0.00%) |
| adnominal clause | 26 | 25 (96.15%) | 1 (3.85%) | 0 (0.00%) |
| renyō form | 55 | 21 (38.18%) | 34 (61.82%) | 0 (0.00%) |
| parallel | 78 | 26 (33.33%) | 52 (66.67%) | 0 (0.00%) |
| other | 155 | 73 (47.10%) | 82 (52.90%) | 0 (0.00%) |
| **total** | 584 | 251 (42.98%) | 333 (57.02%) | 0 (0.00%) |

| Gold distance | Errors | Predicted nearer | Predicted farther | Not comparable |
|---|---|---|---|---|
| 1 | 168 | 0 (0.00%) | 168 (100.00%) | 0 (0.00%) |
| 2 | 134 | 74 (55.22%) | 60 (44.78%) | 0 (0.00%) |
| 3-5 | 180 | 92 (51.11%) | 88 (48.89%) | 0 (0.00%) |
| 6+ | 102 | 85 (83.33%) | 17 (16.67%) | 0 (0.00%) |
| **total** | 584 | 251 (42.98%) | 333 (57.02%) | 0 (0.00%) |

| Decision | Errors | Predicted nearer | Predicted farther | Not comparable |
|---|---|---|---|---|
| classifier | 364 | 251 (68.96%) | 113 (31.04%) | 0 (0.00%) |
| forced | 220 | 0 (0.00%) | 220 (100.00%) | 0 (0.00%) |
| **total** | 584 | 251 (42.98%) | 333 (57.02%) | 0 (0.00%) |

### Extra boundaries (559; the chunker splits where gold does not)

3291 boundaries are correct, 559 are extra, 350 are missing (precision 85.48%, recall 90.39%). `｜` marks the wrong boundary inside a gold bunsetsu.

| # | Token before / token after | Count | Share | Examples |
|---|---|---|---|---|
| 1 | 名詞-サ変接続 / 動詞-自立 | 273 | 48.84% | 投与｜しつつ、、 連続｜して、 依存｜する。 |
| 2 | 記号-括弧開 / 名詞-一般 | 31 | 5.55% | 「｜高台」を、 『｜マーベル1602』で、、 「｜自分は |
| 3 | 記号-括弧開 / 名詞-固有名詞 | 23 | 4.11% | 「｜スティーブン・ストレンジ卿」は、 「｜松前稼」と、 「｜CS 5」シリーズの |
| 4 | 助詞-係助詞 / 名詞-サ変接続 | 21 | 3.76% | 被告は｜,、 演芸では｜,、 顕進氏は｜, |
| 5 | 助詞-格助詞 / 動詞-自立 | 18 | 3.22% | 参加することが｜できたので、、 紹介してもらうことが｜できました。、 伸ばすことに｜なるか |
| 6 | 記号-一般 / 名詞-一般 | 15 | 2.68% | セントラル・｜リーグ審判員の、 インターナショナル・｜マネジメント・グループを、 インターナショナル・マネジメント・｜グループを |
| 7 | 助詞-格助詞 / 名詞-サ変接続 | 12 | 2.15% | 一つに｜,、 錯覚を｜,、 養護教諭が｜, |
| 8 | 記号-空白 / 名詞-固有名詞 | 12 | 2.15% | 「Web ｜Premium」に、 #1 ｜ポルシェが、 JUDY ｜AND MARYなど |
| 9 | 記号-一般 / 名詞-固有名詞 | 11 | 1.97% | 元テニス選手ピート・｜サンプラスと、 アンドレ・｜アガシも、 京義・｜東海線とともに |
| 10 | 助詞-接続助詞 / 名詞-サ変接続 | 11 | 1.97% | やめて｜!、 止めるどころか｜,、 載せきれませんでしたが｜, |
| 11 | 助動詞 / 名詞-サ変接続 | 10 | 1.79% | 思わないような｜,、 決まりました｜!、 できます｜! |
| 12 | 動詞-自立 / 名詞-サ変接続 | 9 | 1.61% | 付きまとい｜行為を、 異なり｜上下黒の、 し｜, |
| 13 | 名詞-一般 / 動詞-自立 | 9 | 1.61% | イベント｜してるらしくて、 バイオリン弓毛｜替を、 憑｜いている |
| 14 | 動詞-自立 / 名詞-一般 | 7 | 1.25% | 取り調べ｜段階では、 い｜なべ市、 早押し｜テーブルを |
| 15 | 記号-括弧開 / 名詞-サ変接続 | 5 | 0.89% | “｜捜査当局の、 「｜補助金などの、 「｜成長していく |
| 16 | 名詞-接尾 / 動詞-自立 | 5 | 0.89% | 特化｜している、 弱体化｜してしまう、 付番｜され、 |
| 17 | 動詞-自立 / 動詞-自立 | 4 | 0.72% | 巻き｜起こりました。、 湧き｜上がってきたのも、 はね｜飛ばされる。 |
| 18 | 接続詞 / 名詞-サ変接続 | 4 | 0.72% | まずは｜,、 一方｜,、 だから｜, |
| 19 | 助詞-副助詞 / 動詞-自立 | 4 | 0.72% | ほど｜なくして、 きついかも｜しれないけど、、 強すぎるのかも｜知れない。 |
| 20 | 助詞-係助詞 / 動詞-自立 | 4 | 0.72% | わけでは｜ありません。、 スキー場でも｜あって、 参加したにも｜かかわらず, |

### Missing boundaries (350; gold splits where the chunker does not)

`｜` marks the missing boundary inside a bunsetsu of the chunker.

| # | Token before / token after | Count | Share | Examples |
|---|---|---|---|---|
| 1 | 助詞-連体化 / 名詞-非自立 | 41 | 11.71% | 歌つきの｜ものが、 長さ1m程度の｜ものが、 人の｜中には、 |
| 2 | 助動詞 / 名詞-非自立 | 39 | 11.14% | メリットである｜ことが、 直勤だった｜ため、、 称えた｜ものと |
| 3 | 動詞-自立 / 名詞-非自立 | 29 | 8.29% | する｜ため行動を、 する｜ものも、 入れる｜ことです。 |
| 4 | 名詞-サ変接続 / 名詞-一般 | 29 | 8.29% | ,｜犯行を、 不手際,｜失態”と、 非難,｜法廷は |
| 5 | 助詞-係助詞 / 記号-括弧開 | 19 | 5.43% | 地域別では｜「、 場合には｜「、 ネバダとは｜「 |
| 6 | 助詞-格助詞 / 記号-括弧開 | 14 | 4.00% | 経緯に関し｜“、 幼い頃から｜「、 仙台藩伊達家を｜「 |
| 7 | 名詞-サ変接続 / 名詞-固有名詞 | 12 | 3.43% | ,｜統一教会の、 田老66・0%、｜仙台39・6%と、 ここ数年,｜統一教会の |
| 8 | 形容詞-自立 / 名詞-非自立 | 11 | 3.14% | 忙しい｜事が、 幼い｜頃から「、 近い｜所には |
| 9 | 連体詞 / 名詞-非自立 | 11 | 3.14% | その｜際,国会議員に対して、 その｜ような、 同じ｜ような |
| 10 | 名詞-サ変接続 / 名詞-副詞可能 | 8 | 2.29% | ,｜昨年の、 ,｜結局のところ,、 ,｜今回の |
| 11 | 名詞-サ変接続 / 名詞-サ変接続 | 7 | 2.00% | 講演会,｜施設,HPなどで、 本音,｜生活,人間性などの、 35%｜向上 |
| 12 | 動詞-非自立 / 名詞-非自立 | 7 | 2.00% | 迷ってる｜方が、 なっている｜ことが、 していく｜なかで、 |
| 13 | 名詞-非自立 / 名詞-一般 | 6 | 1.71% | 最終組み立てのため｜機体部品の、 亡くなったため｜兄エドモンが、 今のところ｜手を |
| 14 | 名詞-一般 / 記号-括弧開 | 6 | 1.71% | 幼児向け番組｜『、 CD&DVDパッケージ｜『、 識別記号｜「 |
| 15 | 名詞-非自立 / 名詞-サ変接続 | 5 | 1.43% | するため｜行動を、 抱えていたため｜生産数は、 50個以上｜保持 |
| 16 | 名詞-接尾 / 名詞-固有名詞 | 5 | 1.43% | なべ市｜藤原町坂本-同市藤原町下野尻を以下の、 なべ市藤原町｜坂本-同市藤原町下野尻を以下の、 なべ市藤原町坂本-同市藤原町｜下野尻を以下の |
| 17 | 名詞-サ変接続 / 名詞-形容動詞語幹 | 5 | 1.43% | ,｜尋常ではない、 ,｜顕進氏は、 ,｜積極的に |
| 18 | 助動詞 / 記号-括弧開 | 5 | 1.43% | Webデザイナー向け製品である｜「、 局所的なら｜「、 した｜「 |
| 19 | 動詞-自立 / 記号-括弧開 | 4 | 1.14% | 貫き｜“、 受け取る｜「、 し｜「後縦靱帯骨化症」と |
| 20 | 名詞-一般 / 名詞-一般 | 4 | 1.14% | 方舟｜伝説である。、 教義｜そのものについて、 九州大学大学院｜法学研究院准教授を |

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
