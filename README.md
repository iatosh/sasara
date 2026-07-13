# sasara（簓）

日本語の**文節係り受け解析**を行う、依存の少ない npm パッケージです。ブラウザ・Node.js の両方で動作し、ニューラルネットワークを使わない軽量な線形モデル（約550KB）で推論します。

*A lightweight (no neural network, ~550KB model), dependency-light Japanese bunsetsu-level dependency parser for Node.js and the browser.*

## インストール

```bash
npm install sasara
```

## 使い方

### ルールベース（モデル不要、後方互換）

```js
import { parse } from 'sasara'

const bunsetsu = await parse('太郎は花子に本を渡した。')
for (const b of bunsetsu) {
  console.log(b.surface, '->', b.head)
}
```

### 学習済みモデル + 信頼度スコア

```js
import { loadParser } from 'sasara'

const parser = await loadParser({ modelPath: 'node_modules/sasara/model/model.json' })
const bunsetsu = await parser.parse('太郎は花子に本を渡した。', true) // 第2引数 true で confidence を付与

for (const b of bunsetsu) {
  console.log(b.surface, '->', b.head, b.confidence)
  // { score: 12.3, probability: 0.91, forced: false }
}
```

`modelPath` はパッケージに同梱されている `model/model.json` を指す絶対/相対パスを渡してください（`import.meta.resolve('sasara/model/model.json')` 等で解決できます）。

### トークン列から直接解析する版（同期）

```js
import { tokenize } from 'kuromojin'
import { parseSync } from 'sasara'

const tokens = await tokenize('太郎は花子に本を渡した。')
const bunsetsu = parseSync(tokens)
```

`loadParser()` が返す `Parser` にも `parseSync(tokens, confidence?)` があり、`kuromojin` のトークン列を自前で用意・再利用したい場合に使えます。

## 出力形式

各文節は `Bunsetsu` オブジェクトです。

```ts
interface Bunsetsu {
  index: number          // 文節の通し番号
  tokens: KuromojiToken[]  // 文節を構成する形態素トークン
  surface: string         // 文節の表層文字列
  head: number | null      // 係り先の文節index。根（文末）なら null
}
```

`loadParser().parse(text, true)` / `parseSync(tokens, true)` を使うと、各文節に `confidence` が追加されます（root は `null`）。

```ts
interface Confidence {
  score: number        // attach 判定の生スコア（正で attach、負で shift）
  probability: number  // |score| をPlatt較正した P(この係り先判定が正しい)。較正係数がないモデルではNaN
  forced: boolean       // true なら文末で強制的に併合された（分類器の判定を経ていない）
}
```

## 精度

UD_Japanese-GSD（train 7,050文、dev 507文、test 543文中507文で評価。kuromojiとのトークン化不整合があった文は評価対象から除外）で学習・評価。UD_Japanese-PUD（ドメイン外、ニュース・Wikipedia等の多言語パラレルコーパス、1,000文中951文で評価）でドメイン外汎化も評価しています。

| データセット | UAS（係り先正解率、root除外） | 文節境界 F1 |
|---|---|---|
| GSD test | **83.31%** | 87.15%（P=84.71% R=89.74%） |
| PUD（ドメイン外） | **81.41%** | 89.77%（P=86.30% R=93.52%） |

UAS は正解の文節境界（gold segmentation）を前提とした、係り先パーサ単体の精度です。文節境界 F1 は別集計で、チャンカーが文を実際にどれだけ正しく文節分割できるかを表します。両方の誤りを含む end-to-end（自動チャンク→パース）の精度はこれらより低くなります。

参考: ルールベース版（モデル無し）の UAS は GSD test で54.66%、PUD で52.32%。

model.json のサイズは 560,048 bytes（約550KB）。

### confidence の信頼性

`probability` は dev set 上の全 attach 判定（`|score|`, 正解/不正解）に Platt scaling（sigmoid）をフィットして得ています。素の `score` の絶対値がどれだけ正誤と相関するかを AUROC で測ると 0.81（非強制判定のみ、dev set）で、実用的な信号として使える水準です。

較正後の reliability（予測確率のビン別に、実際の正解率がどれだけ一致するか）:

| 予測確率帯 | 件数 | 平均予測確率 | 実際の正解率 |
|---|---|---|---|
| 50-60% | 137 | 58.7% | 66.4% |
| 60-70% | 473 | 64.8% | 61.5% |
| 70-80% | 554 | 75.2% | 76.0% |
| 80-90% | 821 | 85.5% | 84.8% |
| 90-100% | 1,348 | 94.6% | 95.1% |

Brier score（全アーク）: 0.1237。

`forced=true`（文末強制併合、全attach判定の約35%を占める）の判定は、`forced=false` の判定と正解率にほぼ差がないため（16.1% vs 17.4%の誤り率）、同じ較正式を使っています。

## アルゴリズム

1. [kuromojin](https://github.com/azu/kuromojin)（IPAdic）で形態素解析
2. IPAdic品詞に基づくルールで文節にチャンク化
3. シフトリデュース法で係り受けを決定。日本語の文節係り受けが持つ強い制約（すべて後方に係る・係り受けが交差しない・文末が根）を前提にしたアルゴリズムで、各判定点（ある文節をスタックの隣に併合するかどうか）を平均化パーセプトロン線形モデルでスコアリングします（Sassano 2004 のシフトリデュース法系列）
4. 素性は係り元/係り先の主辞・語尾の品詞・表層形（表層形は訓練データでの出現頻度が3回未満の語を共有バケットにまとめ、低頻度語彙への過学習を抑制）、機能語（助詞等）、文節間距離、読点の有無、部分木の動的情報など
5. 文末まで係り先が決まらなかった文節は、文末の文節へ強制的に併合される（`confidence.forced` で判別可能）

## 制約

- **入力は1文を想定**しています。複数文からなるテキストの文分割は呼び出し側の責任です（`parse()` / `parseSync()` に文書全体を渡さないでください）
- 形態素解析は IPAdic 品詞体系に依存しています（他の辞書・UniDic等には未対応）
- 「後方係り・非交差・単一ルート」という文節係り受け特有の制約を前提にしたアルゴリズムのため、この制約から外れる構造は表現できません

## ブラウザでの利用

`modelPath`（`node:fs/promises` でファイルを読む）はブラウザでは使えません。代わりに `model` オプションで、`fetch()` 等で取得しパース済みのJSONオブジェクトを直接渡してください。

また `kuromojin` はブラウザ環境では辞書ファイルの場所を明示的に指定する必要があります。`dicPath` オプションで指定してください（`kuromojin.tokenize()` にそのまま渡されます）。

```js
import { loadParser } from 'sasara'

const model = await fetch('/assets/model.json').then((r) => r.json())
const parser = await loadParser({
  model,
  dicPath: '/assets/dict/', // kuromoji辞書ファイル(.dat.gz)を配置したパス
})
```

`parse(text, dicPath)` にも `dicPath` を同様に渡せます。

## ライセンス

- コード: MIT（`LICENSE` 参照）
- `model/model.json`: [UD_Japanese-GSD](https://github.com/UniversalDependencies/UD_Japanese-GSD)（Megagon Labs整備、CC BY-SA 4.0）から学習した派生物のため **CC BY-SA 4.0**（帰属表示・継承）。商用利用可能ですが、再配布・改変時は元コーパスへの帰属表示とCC BY-SA 4.0での継承が必要です
- 評価には [UD_Japanese-PUD](https://github.com/UniversalDependencies/UD_Japanese-PUD)（CC BY-SA 4.0）も使用しています（配布物には含まれません、評価専用）
