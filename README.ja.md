# sasara（簓）

[English](./README.md) | **日本語**

日本語の**文節係り受け解析**を行う npm パッケージです。ニューラルネットワークを使わない軽量な線形モデル（約950KB）で推論するため、依存が少なく、Node.js とブラウザの両方で動作します。

## 特徴

- **軽量・高速** — 学習済みモデルは約950KB。1文あたり約0.1ms で解析できます（うちパーサ本体は0.02ms。残りは形態素解析）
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

係り受けが不要なら、ルールベースのチャンカー単体も使えます。（`parse()` と `loadParser()` は学習した境界分類器で分割するため、精度が少し高くなります。[docs/algorithm.ja.md](./docs/algorithm.ja.md#文節への分割) を参照してください。）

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

## CLI

```bash
npx sasara "太郎は花子に本を渡した。"
# [3] 渡した。
# ├── [0] 太郎は
# ├── [1] 花子に
# └── [2] 本を
```

`-f, --format <tree|list|json>` で出力形式を切り替えられます（デフォルトは `tree`、`tree`コマンド風のルートダウン表示）。`-c, --confidence` で各文節に係り先判定の確率を注記します（例: `(0.91)`、強制併合は `(0.91*)`）。text 引数を省略すると標準入力から1行=1文として読み込みます。

```bash
echo "太郎は花子に本を渡した。" | npx sasara -f json -c | jq '.[].surface'
```

全オプション（`--model`、`--dic`、`--chunk` 等）は `sasara --help` を参照してください。

## 精度

| データセット | UAS（係り先正解率、root除外） | 文節境界 F1 |
|---|---|---|
| GSD test | **83.87%** | 98.45% |
| PUD（ドメイン外） | **83.04%** | 98.89% |

UAS は正解の文節境界を前提とした値です。end-to-end（自動チャンク→解析を、文字範囲の完全一致で採点）の係り受け F1 は GSD test で 78.95%、PUD で 80.12% です。詳細は [docs/evaluation.ja.md](./docs/evaluation.ja.md#end-to-end-の精度) を参照してください。正解データは、並列を右向きの形に直し、文節を kuromoji のトークンに合わせて統合したものです（[正解データの変換](./docs/evaluation.ja.md#正解データの変換)）。そのため、0.2.0 以前に公表した数値とは比較できません。

## 速度

| 計測対象 | スループット | 1文あたり |
|---|---|---|
| `parse()` 全体（形態素解析込み） | **10,574 ± 438 文/秒** | 0.095 ms |
| 係り先決定のみ | 55,868 ± 1,973 文/秒 | 0.018 ms |

end-to-end の実行時間の約5分の4は形態素解析と文節分割が占めており、係り先決定はボトルネックではありません。GSD test（542文 / 12,572トークン）を10回通す計測を5回実行した平均値で、計測環境は Apple M5 Pro / Node.js 26。`npx tsx train/evaluate.ts` で再現できます。

評価規約の詳細、信頼度較正の詳細、アルゴリズムの説明は [docs/evaluation.ja.md](./docs/evaluation.ja.md) と [docs/algorithm.ja.md](./docs/algorithm.ja.md) にあります。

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
- 評価には [UD_Japanese-PUD](https://github.com/UniversalDependencies/UD_Japanese-PUD)（CC BY-SA 3.0）も使用しています（配布物には含まれません）
