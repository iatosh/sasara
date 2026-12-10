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

## Error breakdown

`npx tsx train/error-breakdown.ts` prints where the errors are on GSD dev: attachment errors on gold boundaries, and the chunker's wrong boundaries. It reads GSD dev only, because dev is where choices are made. `--model path/to/model.json` breaks down another model.

> [!NOTE]
> The tables below were measured before the gold data conversion of [#14](https://github.com/iatosh/sasara/issues/14). That change alters the gold data, so the counts will shift; regenerate the tables after it merges.

GSD dev: 477 aligned sentences of 507. 3333 non-root bunsetsu, 552 attachment errors (UAS 83.44%). The totals are the GSD dev row of the [benchmark](#benchmark).

How a dependent is classified: by its last non-symbol token, taking the first class that matches in the row order of the table.

- Case particle: 助詞 with `pos_detail_1` 格助詞, by surface. Topic particle: 係助詞. の: 連体化.
- Adnominal clause: a verb, adjective, or auxiliary in 基本形, or the auxiliary た, when the next bunsetsu is headed by a noun.
- Renyō form: a verb, adjective, or auxiliary whose `conjugated_form` starts with 連用, or the particle て or で after one of them.
- Parallel: the particles と, や, か that are not case particles, or a noun directly followed by 読点.

What stands out:

- **Attachment.** は alone is 15% of the errors (error rate 28.8%), and parallel structures have the highest error rate of any class (38.2%). を, に, と, の, and adnominal clauses are below 9%. The error rate is 7.3% when the gold head is the next bunsetsu and 27 to 37% beyond; at distance 6 or more, 89% of the errors attach too near. 37 dependents have their gold head to the left, which the decoder cannot produce.
- **Extra boundaries.** Half of them (250 of 508) are one pattern: a サ変 noun followed by する or できる, which gold keeps in one bunsetsu. The word after an opening bracket (55) and the middle dot or space inside a name (35) follow.
- **Missing boundaries.** 131 of 322 are a 非自立 noun (こと, もの, ため, …) that starts a bunsetsu in gold and never does in the chunker. An opening bracket glued to the preceding bunsetsu accounts for 40 more.
- **Half-width punctuation.** kuromoji tags half-width `,` `!` `?` as 名詞-サ変接続, so the chunker treats them as nouns: 64 extra and 62 missing boundaries. These are the 名詞-サ変接続 rows whose examples show `,` or `!`. Such a bunsetsu is also classified by its comma, into "other".

### Attachment errors by class of the dependent

| Class | Count | Errors | Error rate | Share of errors |
|---|---|---|---|---|
| case particle が | 234 | 42 | 17.95% | 7.61% |
| case particle を | 302 | 19 | 6.29% | 3.44% |
| case particle に | 248 | 20 | 8.06% | 3.62% |
| case particle で | 102 | 23 | 22.55% | 4.17% |
| case particle と | 108 | 9 | 8.33% | 1.63% |
| case particle から | 54 | 12 | 22.22% | 2.17% |
| case particle より | 4 | 1 | 25.00% | 0.18% |
| case particle へ | 6 | 0 | 0.00% | 0.00% |
| case particle (other) | 90 | 17 | 18.89% | 3.08% |
| topic particle は | 288 | 83 | 28.82% | 15.04% |
| topic particle も | 103 | 23 | 22.33% | 4.17% |
| topic particle (other) | 3 | 0 | 0.00% | 0.00% |
| の (adnominal) | 536 | 23 | 4.29% | 4.17% |
| adnominal clause | 289 | 24 | 8.30% | 4.35% |
| renyō form | 201 | 49 | 24.38% | 8.88% |
| parallel | 186 | 71 | 38.17% | 12.86% |
| other | 579 | 136 | 23.49% | 24.64% |
| **total** | 3333 | 552 | 16.56% | 100.00% |

### Class "other" by the POS of its last non-symbol token

| Last non-symbol token | Count | Errors | Error rate | Share of errors |
|---|---|---|---|---|
| 名詞-サ変接続 | 75 | 21 | 28.00% | 15.44% |
| 助動詞 | 74 | 7 | 9.46% | 5.15% |
| 助詞-接続助詞 | 73 | 22 | 30.14% | 16.18% |
| 連体詞 | 58 | 0 | 0.00% | 0.00% |
| 副詞-一般 | 54 | 20 | 37.04% | 14.71% |
| 接続詞 | 42 | 5 | 11.90% | 3.68% |
| 助詞-副詞化 | 38 | 6 | 15.79% | 4.41% |
| 副詞-助詞類接続 | 34 | 7 | 20.59% | 5.15% |
| 助詞-副助詞 | 32 | 11 | 34.38% | 8.09% |
| 名詞-一般 | 23 | 6 | 26.09% | 4.41% |
| 名詞-副詞可能 | 22 | 11 | 50.00% | 8.09% |
| 名詞-接尾 | 19 | 5 | 26.32% | 3.68% |
| 名詞-非自立 | 16 | 5 | 31.25% | 3.68% |
| 動詞-自立 | 4 | 1 | 25.00% | 0.74% |
| 名詞-形容動詞語幹 | 3 | 2 | 66.67% | 1.47% |
| 接頭詞-名詞接続 | 3 | 2 | 66.67% | 1.47% |
| 助詞-並立助詞 | 2 | 1 | 50.00% | 0.74% |
| 感動詞 | 2 | 0 | 0.00% | 0.00% |
| 名詞-固有名詞 | 2 | 2 | 100.00% | 1.47% |
| 記号-一般 | 1 | 1 | 100.00% | 0.74% |
| 名詞-数 | 1 | 1 | 100.00% | 0.74% |
| 形容詞-自立 | 1 | 0 | 0.00% | 0.00% |
| **total** | 579 | 136 | 23.49% | 100.00% |

### Attachment errors by gold distance

| Gold distance | Count | Errors | Error rate | Share of errors |
|---|---|---|---|---|
| 1 | 2094 | 152 | 7.26% | 27.54% |
| 2 | 456 | 124 | 27.19% | 22.46% |
| 3-5 | 526 | 158 | 30.04% | 28.62% |
| 6+ | 220 | 81 | 36.82% | 14.67% |
| leftward | 37 | 37 | 100.00% | 6.70% |
| **total** | 3333 | 552 | 16.56% | 100.00% |

### Attachment errors by kind of decision

| Decision | Count | Errors | Error rate | Share of errors |
|---|---|---|---|---|
| classifier | 2161 | 348 | 16.10% | 63.04% |
| forced | 1172 | 204 | 17.41% | 36.96% |
| **total** | 3333 | 552 | 16.56% | 100.00% |

### Direction of the errors

| Class | Errors | Predicted nearer | Predicted farther | Not comparable |
|---|---|---|---|---|
| case particle が | 42 | 18 (42.86%) | 18 (42.86%) | 6 (14.29%) |
| case particle を | 19 | 5 (26.32%) | 5 (26.32%) | 9 (47.37%) |
| case particle に | 20 | 2 (10.00%) | 15 (75.00%) | 3 (15.00%) |
| case particle で | 23 | 10 (43.48%) | 13 (56.52%) | 0 (0.00%) |
| case particle と | 9 | 3 (33.33%) | 6 (66.67%) | 0 (0.00%) |
| case particle から | 12 | 5 (41.67%) | 7 (58.33%) | 0 (0.00%) |
| case particle より | 1 | 0 (0.00%) | 1 (100.00%) | 0 (0.00%) |
| case particle (other) | 17 | 9 (52.94%) | 7 (41.18%) | 1 (5.88%) |
| topic particle は | 83 | 21 (25.30%) | 56 (67.47%) | 6 (7.23%) |
| topic particle も | 23 | 9 (39.13%) | 13 (56.52%) | 1 (4.35%) |
| の (adnominal) | 23 | 15 (65.22%) | 0 (0.00%) | 8 (34.78%) |
| adnominal clause | 24 | 24 (100.00%) | 0 (0.00%) | 0 (0.00%) |
| renyō form | 49 | 19 (38.78%) | 30 (61.22%) | 0 (0.00%) |
| parallel | 71 | 24 (33.80%) | 45 (63.38%) | 2 (2.82%) |
| other | 136 | 64 (47.06%) | 71 (52.21%) | 1 (0.74%) |
| **total** | 552 | 228 (41.30%) | 287 (51.99%) | 37 (6.70%) |

| Gold distance | Errors | Predicted nearer | Predicted farther | Not comparable |
|---|---|---|---|---|
| 1 | 152 | 0 (0.00%) | 152 (100.00%) | 0 (0.00%) |
| 2 | 124 | 66 (53.23%) | 58 (46.77%) | 0 (0.00%) |
| 3-5 | 158 | 90 (56.96%) | 68 (43.04%) | 0 (0.00%) |
| 6+ | 81 | 72 (88.89%) | 9 (11.11%) | 0 (0.00%) |
| leftward | 37 | 0 (0.00%) | 0 (0.00%) | 37 (100.00%) |
| **total** | 552 | 228 (41.30%) | 287 (51.99%) | 37 (6.70%) |

| Decision | Errors | Predicted nearer | Predicted farther | Not comparable |
|---|---|---|---|---|
| classifier | 348 | 228 (65.52%) | 95 (27.30%) | 25 (7.18%) |
| forced | 204 | 0 (0.00%) | 192 (94.12%) | 12 (5.88%) |
| **total** | 552 | 228 (41.30%) | 287 (51.99%) | 37 (6.70%) |

### Extra boundaries (508; the chunker splits where gold does not)

3011 boundaries are correct, 508 are extra, 322 are missing (precision 85.56%, recall 90.34%). `｜` marks the wrong boundary inside a gold bunsetsu.

| # | Token before / token after | Count | Share | Examples |
|---|---|---|---|---|
| 1 | 名詞-サ変接続 / 動詞-自立 | 250 | 49.21% | 投与｜しつつ、、 連続｜して、 依存｜する。 |
| 2 | 記号-括弧開 / 名詞-一般 | 30 | 5.91% | 「｜高台」を、 『｜マーベル1602』で、、 「｜自分は |
| 3 | 記号-括弧開 / 名詞-固有名詞 | 21 | 4.13% | 「｜スティーブン・ストレンジ卿」は、 「｜松前稼」と、 「｜CS 5」シリーズの |
| 4 | 助詞-係助詞 / 名詞-サ変接続 | 19 | 3.74% | 演芸では｜,、 顕進氏は｜,、 コンサルタントは｜, |
| 5 | 助詞-格助詞 / 動詞-自立 | 16 | 3.15% | 参加することが｜できたので、、 紹介してもらうことが｜できました。、 伸ばすことに｜なるか |
| 6 | 記号-一般 / 名詞-一般 | 15 | 2.95% | セントラル・｜リーグ審判員の、 インターナショナル・｜マネジメント・グループを、 インターナショナル・マネジメント・｜グループを |
| 7 | 助詞-接続助詞 / 名詞-サ変接続 | 11 | 2.17% | やめて｜!、 止めるどころか｜,、 載せきれませんでしたが｜, |
| 8 | 記号-一般 / 名詞-固有名詞 | 10 | 1.97% | 元テニス選手ピート・｜サンプラスと、 アンドレ・｜アガシも、 財団法人大阪市スポーツ・｜みどり振興協会である。 |
| 9 | 記号-空白 / 名詞-固有名詞 | 10 | 1.97% | 「Web ｜Premium」に、 #1 ｜ポルシェが、 『Phoenix ｜Rising』が |
| 10 | 動詞-自立 / 名詞-サ変接続 | 9 | 1.77% | 付きまとい｜行為を、 異なり｜上下黒の、 し｜, |
| 11 | 助詞-格助詞 / 名詞-サ変接続 | 9 | 1.77% | 一つに｜,、 錯覚を｜,、 養護教諭が｜, |
| 12 | 助動詞 / 名詞-サ変接続 | 9 | 1.77% | 思わないような｜,、 決まりました｜!、 できます｜! |
| 13 | 名詞-一般 / 動詞-自立 | 8 | 1.57% | イベント｜してるらしくて、 バイオリン弓毛｜替を、 憑｜いている |
| 14 | 動詞-自立 / 名詞-一般 | 5 | 0.98% | い｜なべ市、 早押し｜テーブルを、 早押し｜ボタンの |
| 15 | 名詞-接尾 / 動詞-自立 | 5 | 0.98% | 特化｜している、 弱体化｜してしまう、 付番｜され、 |
| 16 | 動詞-自立 / 動詞-自立 | 4 | 0.79% | 巻き｜起こりました。、 湧き｜上がってきたのも、 はね｜飛ばされる。 |
| 17 | 記号-括弧開 / 名詞-サ変接続 | 4 | 0.79% | 「｜補助金などの、 「｜成長していく、 “｜主催者発表数”に |
| 18 | 助詞-係助詞 / 動詞-自立 | 4 | 0.79% | わけでは｜ありません。、 スキー場でも｜あって、 参加したにも｜かかわらず, |
| 19 | 助詞-連体化 / 名詞-一般 | 4 | 0.79% | 幸福の｜科学の、 被害者の｜会の、 幸福の｜科学統合スレッドでは, |
| 20 | 接続詞 / 名詞-サ変接続 | 3 | 0.59% | まずは｜,、 一方｜,、 それに｜, |

### Missing boundaries (322; gold splits where the chunker does not)

`｜` marks the missing boundary inside a bunsetsu of the chunker.

| # | Token before / token after | Count | Share | Examples |
|---|---|---|---|---|
| 1 | 助詞-連体化 / 名詞-非自立 | 38 | 11.80% | 歌つきの｜ものが、 長さ1m程度の｜ものが、 人の｜中には、 |
| 2 | 助動詞 / 名詞-非自立 | 36 | 11.18% | メリットである｜ことが、 直勤だった｜ため、、 称えた｜ものと |
| 3 | 動詞-自立 / 名詞-非自立 | 25 | 7.76% | する｜ため行動を、 する｜ものも、 入れる｜ことです。 |
| 4 | 名詞-サ変接続 / 名詞-一般 | 25 | 7.76% | ,｜書籍や、 講演会,施設,｜HPなどで、 本音,生活,｜人間性などの |
| 5 | 助詞-係助詞 / 記号-括弧開 | 17 | 5.28% | 地域別では｜「、 場合には｜「、 ネバダとは｜「 |
| 6 | 助詞-格助詞 / 記号-括弧開 | 13 | 4.04% | 幼い頃から｜「、 仙台藩伊達家を｜「、 宇和島藩伊達家を｜「 |
| 7 | 名詞-サ変接続 / 名詞-固有名詞 | 11 | 3.42% | ,｜統一教会の、 田老66・0%、｜仙台39・6%と、 ここ数年,｜統一教会の |
| 8 | 形容詞-自立 / 名詞-非自立 | 11 | 3.42% | 忙しい｜事が、 幼い｜頃から「、 近い｜所には |
| 9 | 連体詞 / 名詞-非自立 | 11 | 3.42% | その｜際,国会議員に対して、 その｜ような、 同じ｜ような |
| 10 | 名詞-サ変接続 / 名詞-サ変接続 | 7 | 2.17% | 講演会,｜施設,HPなどで、 本音,｜生活,人間性などの、 35%｜向上 |
| 11 | 名詞-サ変接続 / 名詞-副詞可能 | 7 | 2.17% | ,｜昨年の、 ,｜今回の、 ,｜そもそも10円だって |
| 12 | 動詞-非自立 / 名詞-非自立 | 6 | 1.86% | 迷ってる｜方が、 なっている｜ことが、 乗り出している｜ことが |
| 13 | 名詞-非自立 / 名詞-サ変接続 | 5 | 1.55% | するため｜行動を、 抱えていたため｜生産数は、 50個以上｜保持 |
| 14 | 名詞-接尾 / 名詞-固有名詞 | 5 | 1.55% | なべ市｜藤原町坂本-同市藤原町下野尻を以下の、 なべ市藤原町｜坂本-同市藤原町下野尻を以下の、 なべ市藤原町坂本-同市藤原町｜下野尻を以下の |
| 15 | 名詞-サ変接続 / 名詞-形容動詞語幹 | 5 | 1.55% | ,｜尋常ではない、 ,｜顕進氏は、 ,｜積極的に |
| 16 | 名詞-非自立 / 名詞-一般 | 5 | 1.55% | 最終組み立てのため｜機体部品の、 亡くなったため｜兄エドモンが、 今のところ｜手を |
| 17 | 助動詞 / 記号-括弧開 | 5 | 1.55% | Webデザイナー向け製品である｜「、 局所的なら｜「、 した｜「 |
| 18 | 名詞-一般 / 記号-括弧開 | 5 | 1.55% | CD&DVDパッケージ｜『、 識別記号｜「、 専門チャンネル｜「 |
| 19 | 助詞-格助詞 / 名詞-非自立 | 4 | 1.24% | なべ市藤原町坂本-同市藤原町下野尻を｜以下の、 させる」という｜ものだった。、 すぐれているという｜ことも |
| 20 | 名詞-一般 / 名詞-一般 | 3 | 0.93% | 方舟｜伝説である。、 九州大学大学院｜法学研究院准教授を、 娘｜マルガレーテと |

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
