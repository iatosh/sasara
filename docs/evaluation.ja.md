# 評価

[English](./evaluation.md) | **日本語**

## データセットと評価規約

UD_Japanese-GSD（train 7,050文）で学習し、GSD test と、ドメイン外の UD_Japanese-PUD（ニュース・Wikipedia由来のパラレルコーパス）で評価しています。

UAS と文節境界 F1 は、正解の文節境界が kuromoji のトークン境界に乗っている必要があるため、kuromoji とのトークン化不整合があった文を除外して測っています（GSD test 543文中507文、PUD 1,000文中951文で評価）。end-to-end の精度は文字範囲で比較するので、全文を使います。学習済みモデル `model.json` は 560,048 bytes（gzip 後 116,428 bytes）です。

## 精度

| データセット | UAS（係り先正解率、root除外） | 文節境界 F1 |
|---|---|---|
| GSD test | **83.31%** | 87.15%（P=84.71% / R=89.74%） |
| PUD（ドメイン外） | **81.41%** | 89.77%（P=86.30% / R=93.52%） |

> [!IMPORTANT]
> UAS は正解の文節境界（gold segmentation）を前提とした、係り先決定パーサ単体の精度です。文節境界 F1 はチャンカーが実際にどれだけ正しく文節分割できるかを表す別指標で、両方の誤りを含む end-to-end（自動チャンク→パース）の精度はこれらより低くなります。

### end-to-end の精度

`parse()` の利用者が実際に得る精度です。生文を形態素解析し、自動でチャンクして解析した結果を、文字オフセットで正解と比較します。

| データセット | 文数 | Precision | Recall | F1 |
|---|---|---|---|---|
| GSD test | 543 | 41.78% | 43.95% | **42.83%** |
| PUD（ドメイン外） | 999 | 42.90% | 46.25% | **44.51%** |

- 予測した依存は、係り元と係り先の範囲がどちらも正解の文節の範囲と一致し、かつ正解でもその係り元がその係り先に係っているときに正解とします。
- Precision は「正解した依存 / 予測した root 以外の文節」、Recall は「正解した依存 / 正解の root 以外の文節」です。
- PUD の1文は、正解の文節が単一の部分木にならないため除外しています。

UAS より大幅に低いのは、1つの依存が正解になるには2つの範囲が完全に一致する必要があるためです。GSD test では、予測した文節のうち正解の範囲と完全に一致するのは70%で、係り元と係り先の両方が一致する依存は49%です。文節境界 F1 が高く見えるのは、境界を1つずつ、整列できた文だけで採点しているためです。

## 速度

| 計測対象 | スループット | 1文あたり |
|---|---|---|
| `parse()` 全体（形態素解析＋チャンク＋デコード） | **9,951 ± 562 文/秒**（224,595 トークン/秒） | 0.101 ms |
| 係り先決定のみ（`decodeShiftReduce`） | 45,750 ± 2,911 文/秒（1,032,128 トークン/秒） | 0.022 ms |

デコードが占めるのは end-to-end のおよそ1/5で、残りは kuromoji の形態素解析です。したがってモデルを多少重くしても、実時間への影響は比較的小さくなります。

計測規約:

- 1 run は GSD test 全体（507文 / 11,479トークン）を1周することを指します。表の値は10 run の平均で、± は run ごとのスループットの標本標準偏差です。
- 本計測の前にウォームアップを1周入れており、JIT のウォームアップと kuromoji 辞書の初回ロードは計測に含めていません。実運用では短命なプロセスほど辞書ロードが支配的になります。
- ベンチマーク中は kuromojin の LRU トークン化キャッシュを無効化しています（`tokenize(text, { noCacheTokenize: true })`）。有効なままだと2周目以降は形態素解析が丸ごとスキップされ、end-to-end のスループットが約3倍に見かけ上跳ね上がります。
- 計測環境: Apple M5 Pro、Node.js 26。

`npx tsx train/evaluate.ts` で再現できます。反復回数は環境変数 `SPEED_RUNS` で変更でき、`SPEED_RUNS=0` で計測をスキップします。

## ベンチマーク

`npm run bench` は上記の数値をすべて1つの表で出力します。別々の実験の結果を同じ形で比較するためのコマンドです。`train/data/` に3つのツリーバンクが必要です（`npx tsx train/download-gsd.ts` と `npx tsx train/download-pud.ts`）。

```bash
npm run bench                                    # Markdown の表
npm run bench -- --compare bench/baseline.json   # 各セルにベースラインとの差も表示
npm run --silent bench -- --json                 # 同じ数値を JSON で出力
npm run bench -- --model path/to/model.json      # 別のモデルを指定（既定: model/model.json）
```

- GSD dev、GSD test、PUD を1行ずつ出力します。列は、文数（整列できた文 / 全文）、UAS、文節境界の Precision・Recall・F1、end-to-end の Precision・Recall・F1 です。
- その下に、モデルサイズ（そのままと gzip 後）と、係り先決定のみ・end-to-end それぞれの文/秒（GSD test で10 run の平均、計測方法は[速度](#速度)と同じ）、CPU と Node.js のバージョンを出力します。
- `bench/baseline.json` は、`main` の `model/model.json` に対する `--json` の出力です。`--compare` の差は、精度がポイント、サイズが bytes、速度がパーセントです。
- 精度とサイズは決定的です。速度は決定的ではなく、同じマシンでも run ごとに10%以上動きます。ベースラインの CPU が異なる場合、速度の差は表示しません。

表をどこに添付するかは [CONTRIBUTING.md](../CONTRIBUTING.md#benchmark-results) にあります。

## 信頼度スコアの信頼性

`probability` は、`|score|` と判定の正誤の組に Platt scaling（シグモイド較正）をフィットして得た値です。`|score|` 自体の識別力は AUROC 0.81（dev set・非強制判定）で、閾値運用に耐える水準です。

較正の質（dev set、予測確率のビン別に実際の正解率と突き合わせ）:

![Reliability diagram: predicted probability vs. observed accuracy](./assets/reliability.svg)

| 予測確率帯 | 件数 | 平均予測確率 | 実際の正解率 |
|---|---|---|---|
| 50–60% | 137 | 58.7% | 66.4% |
| 60–70% | 473 | 64.8% | 61.5% |
| 70–80% | 554 | 75.2% | 76.0% |
| 80–90% | 821 | 85.5% | 84.8% |
| 90–100% | 1,348 | 94.6% | 95.1% |

Brier score は 0.1237（全アーク）。`forced=true`（文末強制併合。全 attach 判定の約35%）は `forced=false` と誤り率がほぼ同じ（16.1% / 17.4%）であるため、同じ較正式を適用しています。

図は `npx tsx train/generate-reliability-svg.ts` で再生成できます。
