# sasara（簓）

日本語の**文節係り受け解析**を行う npm パッケージです。ニューラルネットワークを使わない軽量な線形モデル（約550KB）で推論するため、依存が少なく、Node.js とブラウザの両方で動作します。

*[English README is here](./README.en.md).*

## 特徴

- **軽量・高速** — 学習済みモデルは約550KB。文節数10〜20の文なら推論はマイクロ秒オーダーで、実行時間は形態素解析が支配的です
- **信頼度スコア付き** — 係り先ごとに較正済みの確率（この判定がどれくらい正しそうか）を返せます
- **ブラウザ対応** — 辞書・モデルのパスを注入でき、バンドラでそのまま使えます
- **TypeScript製** — 型定義同梱

## インストール

```bash
npm install sasara
```

## 使い方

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

`parse()` は同梱の学習済みモデルを初回呼び出し時に自動で読み込みます。

### 信頼度スコア

```js
import { loadParser } from 'sasara'

const parser = await loadParser({ confidence: true })
const bunsetsu = await parser.parse('太郎は花子に本を渡した。')

for (const b of bunsetsu) {
  console.log(b.surface, '->', b.head, b.confidence)
  // { score: 12.3, probability: 0.91, forced: false }
}
```

### トークン列から直接解析する（同期）

形態素解析の結果を自前で持っている場合は、`kuromojin` のトークン列を直接渡せます。

```js
import { tokenize } from 'kuromojin'
import { loadParser } from 'sasara'

const parser = await loadParser()
const tokens = await tokenize('太郎は花子に本を渡した。')
const bunsetsu = parser.parseSync(tokens)
```

### 文節分割だけ使う

係り受けが不要なら、チャンカー単体も使えます。

```js
import { tokenize } from 'kuromojin'
import { chunk } from 'sasara'

const bunsetsu = chunk(await tokenize('太郎は花子に本を渡した。'))
// head は未設定（null）のまま返る
```

> [!NOTE]
> 入力は**1文**を想定しています。複数文からなるテキストの文分割は呼び出し側で行ってください。

## 出力形式

各文節は `Bunsetsu` オブジェクトです。

```ts
interface Bunsetsu {
  index: number            // 文節の通し番号
  tokens: KuromojiToken[]  // 文節を構成する形態素トークン
  surface: string          // 文節の表層文字列
  head: number | null      // 係り先の文節 index。根（文末）なら null
}
```

`confidence: true` を指定すると、各文節に `confidence` が付きます（根は `null`）。

```ts
interface Confidence {
  score: number        // attach 判定の生スコア（正で attach、負で shift）
  probability: number  // P(この係り先判定が正しい)。|score| を Platt 較正した値
  forced: boolean      // true なら文末で強制的に併合された（分類器の判定を経ていない）
}
```

## 精度

UD_Japanese-GSD（train 7,050文）で学習し、GSD test と、ドメイン外の UD_Japanese-PUD（ニュース・Wikipedia由来のパラレルコーパス）で評価しています。

| データセット | UAS（係り先正解率、root除外） | 文節境界 F1 |
|---|---|---|
| GSD test | **83.31%** | 87.15%（P=84.71% / R=89.74%） |
| PUD（ドメイン外） | **81.41%** | 89.77%（P=86.30% / R=93.52%） |

> [!IMPORTANT]
> UAS は正解の文節境界（gold segmentation）を前提とした、係り先決定パーサ単体の精度です。文節境界 F1 はチャンカーが実際にどれだけ正しく文節分割できるかを表す別指標で、両方の誤りを含む end-to-end（自動チャンク→パース）の精度はこれらより低くなります。

kuromoji とのトークン化不整合があった文は評価から除外しています（GSD test 543文中507文、PUD 1,000文中951文で評価）。学習済みモデル `model.json` は 560,048 bytes です。

### 信頼度スコアの信頼性

`probability` は、`|score|` と判定の正誤の組に Platt scaling（シグモイド較正）をフィットして得た値です。`|score|` 自体の識別力は AUROC 0.81（dev set・非強制判定）で、閾値運用に耐える水準です。

較正の質（dev set、予測確率のビン別に実際の正解率と突き合わせ）:

| 予測確率帯 | 件数 | 平均予測確率 | 実際の正解率 |
|---|---|---|---|
| 50–60% | 137 | 58.7% | 66.4% |
| 60–70% | 473 | 64.8% | 61.5% |
| 70–80% | 554 | 75.2% | 76.0% |
| 80–90% | 821 | 85.5% | 84.8% |
| 90–100% | 1,348 | 94.6% | 95.1% |

Brier score は 0.1237（全アーク）。`forced=true`（文末強制併合。全 attach 判定の約35%）は `forced=false` と誤り率がほぼ同じ（16.1% / 17.4%）であるため、同じ較正式を適用しています。

## アルゴリズム

1. [kuromojin](https://github.com/azu/kuromojin)（IPAdic）で形態素解析
2. IPAdic 品詞に基づくルールで文節にチャンク化（自立語で文節を開始し、付属語・接尾・句読点を直前の文節へ付加。複合名詞は同一文節にまとめる）
3. シフトリデュース法で係り先を決定。日本語の文節係り受けが持つ強い制約 — すべて後方に係る・係り受けは交差しない・文末が根 — を前提に、各判定点（文節をスタック隣の文節へ併合するか）を**平均化パーセプトロンの線形モデル**でスコアリングします（Sassano 2004 の線形時間シフトリデュース法の系列）
4. 素性は、係り元・係り先の主辞と語尾の品詞・表層形・活用形、助詞（は・が・を・に等の識別）、文節間距離のバケット、読点・括弧の有無、解析途中の部分木の動的情報（係り先候補が既に持つ係り元の助詞集合など）と、それらの結合素性です。表層形は訓練データでの出現頻度が3回未満の語を共有バケットにまとめ、特定コーパスの語彙への過学習を抑えています
5. 文末まで係り先が決まらなかった文節は文末の文節へ強制的に併合されます（`confidence.forced` で判別可能）

## 制約

- 入力は1文を想定しています（文分割は呼び出し側の責任）
- 形態素解析は IPAdic 品詞体系に依存します（UniDic 等の他辞書は未対応）
- 「後方係り・非交差・単一ルート」の制約から外れる構造（倒置など）は表現できません

## ブラウザでの利用

ブラウザではファイルシステムがないため、モデル JSON を `fetch()` 等で取得して `model` オプションに直接渡してください。kuromoji の辞書ファイルの場所も `dicPath` で指定が必要です。

```js
import { loadParser } from 'sasara'

const model = await fetch('/assets/model.json').then((r) => r.json())
const parser = await loadParser({
  model,
  dicPath: '/assets/dict/', // kuromoji 辞書ファイル(.dat.gz)を配置したパス
})
```

モデル JSON はパッケージの `sasara/model/model.json` にあります。ビルド時にアセットとしてコピーしてください。

## ライセンス

- コード: [MIT](./LICENSE)
- `model/model.json`: [UD_Japanese-GSD](https://github.com/UniversalDependencies/UD_Japanese-GSD)（Megagon Labs 整備）から学習した派生物のため **CC BY-SA 4.0** です。商用利用できますが、再配布・改変時は元コーパスへの帰属表示と同ライセンスでの継承が必要です
- 評価には [UD_Japanese-PUD](https://github.com/UniversalDependencies/UD_Japanese-PUD)（CC BY-SA 4.0）も使用しています（配布物には含まれません）
