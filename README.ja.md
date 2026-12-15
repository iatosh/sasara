# sasara（簓）

[English](./README.md) | **日本語**

日本語の文を文節に分け、文節どうしの係り受けを返す npm パッケージです。Node.js とブラウザで動きます。

```bash
npx sasara "太郎は花子に本を渡した。"
# [3] 渡した。
# ├── [0] 太郎は
# ├── [1] 花子に
# └── [2] 本を
```

## 特徴

- **小さい**：学習済みモデルは約 460 KB（gzip 後 約 270 KB）。ニューラルネットワークは使いません
- **速い**：1 文あたり 0.2 ms 以下（形態素解析込み）
- **信頼度付き**：係り先ごとに、その判定が正しい確率を返せます
- **どこでも動く**：Node.js、ブラウザ、ESM、CommonJS。型定義を同梱
- **依存は 1 つ**：形態素解析の [kuromojin](https://github.com/azu/kuromojin)（IPAdic）だけ

## インストール

```bash
npm install sasara
```

## 使い方

```js
import { parse } from 'sasara'

const bunsetsu = await parse('太郎は花子に本を渡した。')
for (const b of bunsetsu) console.log(b.index, b.surface, '->', b.head)
// 0 太郎は -> 3
// 1 花子に -> 3
// 2 本を -> 3
// 3 渡した。 -> null
```

`head` は係り先の文節の番号です。文末の文節は `null` になります。

> [!NOTE]
> 入力は 1 文です。複数の文を含むテキストは、呼び出す側で文に分けてください。

### 信頼度を付ける

```js
import { loadParser } from 'sasara'

const parser = await loadParser({ confidence: true })
const bunsetsu = await parser.parse('太郎は花子に本を渡した。')
console.log(bunsetsu[1].confidence)
// { score: 1716.8, probability: 0.97, forced: true }
```

### 形態素解析の結果を渡す（同期）

```js
import { tokenize } from 'kuromojin'
import { loadParser } from 'sasara'

const parser = await loadParser()
const bunsetsu = parser.parseSync(await tokenize('太郎は花子に本を渡した。'))
```

### 文節に分けるだけ

```js
import { tokenize } from 'kuromojin'
import { chunk } from 'sasara'

const bunsetsu = chunk(await tokenize('太郎は花子に本を渡した。'))
// head はすべて null
```

`chunk()` はルールだけで分けます。`parse()` と `loadParser()` は学習した分類器で分けるので、境界の精度が少し高くなります。

### ブラウザで使う

ブラウザではモデルと辞書を自動で見つけられないので、両方を渡します。

```js
import { loadParser } from 'sasara'

const model = await fetch('/assets/model.json').then((r) => r.json())
const parser = await loadParser({ model, dicPath: '/assets/dict/' })
```

- モデルはパッケージの `sasara/model/model.json` です。ビルド時にアセットとしてコピーしてください
- `dicPath` は kuromoji の辞書ファイル（`.dat.gz`）を置いた場所です

## API

| 関数 | 説明 |
|---|---|
| `parse(text, dicPath?)` | 1 文を解析して `Promise<Bunsetsu[]>` を返す。同梱のモデルを初回に読み込む |
| `loadParser(options?)` | 設定を指定してパーサを作る。`Promise<Parser>` を返す |
| `parser.parse(text)` | 1 文を解析する（非同期） |
| `parser.parseSync(tokens)` | kuromojin のトークン列を解析する（同期） |
| `chunk(tokens)` | ルールで文節に分けるだけ。係り先は決めない |

`loadParser()` のオプション:

| オプション | 既定 | 説明 |
|---|---|---|
| `confidence` | `false` | 各文節に `confidence` を付ける |
| `chunker` | `'model'` | 文節の分け方。`'model'` は学習した分類器、`'rules'` はルールだけ |
| `model` | 同梱のモデル | 読み込み済みのモデル JSON。ブラウザでは必須 |
| `modelPath` | 同梱のモデル | モデル JSON のパス（Node.js） |
| `dicPath` | kuromojin の既定 | kuromoji の辞書の場所。ブラウザでは必須 |

### 出力

```ts
interface Bunsetsu {
  index: number            // 文節の番号
  surface: string          // 文節の文字列
  tokens: KuromojiToken[]  // 文節を作る形態素
  head: number | null      // 係り先の文節の番号。文末の文節は null
}

// confidence: true のとき、各文節に confidence が付く（文末の文節は null）
interface Confidence {
  probability: number  // この係り先が正しい確率（較正済み）
  score: number        // 判定の生のスコア
  forced: boolean      // true なら、文末で強制的に係り先が決まった（分類器の判定を経ていない）
}
```

## CLI

```bash
npx sasara "太郎は花子に本を渡した。"         # 木で表示
npx sasara -f list "太郎は花子に本を渡した。"  # 1 行に 1 文節
npx sasara -f json -c "太郎は花子に本を渡した。" | jq '.[].surface'
cat sentences.txt | npx sasara -f json         # 標準入力から、1 行を 1 文として読む
```

| オプション | 説明 |
|---|---|
| `-f, --format <tree\|list\|json>` | 出力形式。既定は `tree` |
| `-c, --confidence` | 係り先の確率を付ける。例 `(0.97)`。`*` は文末への強制的な係り |
| `--chunk` | 文節に分けるだけ |
| `--model <path>` | 別のモデルを使う |
| `--dic <path>` | kuromoji の辞書の場所 |

## 精度と速度

| データセット | 係り先の正解率 | 文節境界 F1 | 文節分割からの係り受け F1 |
|---|---|---|---|
| UD_Japanese-GSD test | 87.60% | 98.45% | 82.19% |
| UD_Japanese-PUD（別ドメイン） | 88.28% | 98.89% | 85.12% |

- 係り先の正解率は、正解の文節を与えたときの値です。右端の列は、生の文から文節分割と解析を続けて行ったときの値です
- 速度は Apple M5 Pro、Node.js 26 で、1 文あたり 0.2 ms 以下です。その約 3 分の 2 は形態素解析と文節分割です
- 測り方、誤りの内訳、信頼度の較正、実験の記録は [docs/evaluation.ja.md](./docs/evaluation.ja.md) にあります
- 仕組みは [docs/algorithm.ja.md](./docs/algorithm.ja.md) にあります

## 知っておくこと

- 文節の定義は UD_Japanese-GSD に従います。京大コーパス系（CaboCha、KNP）とは切り方が一部異なります
- 係り先は必ず右側の文節です。交差する係り受けは出力しません
- 形態素解析は kuromoji と IPAdic に固定です。別の辞書のトークン列には対応していません
- 学習データは主にニュース、Web、Wikipedia の文章です。話し言葉や専門的な文書では精度が下がります

## 開発

```bash
npm install
npm run typecheck && npm run build && npm test
npx tsx train/download-gsd.ts && npx tsx train/download-pud.ts   # 評価データを train/data/ に取得
npm run bench -- --compare bench/baseline.json                    # 精度・大きさ・速度を基準と比べる
```

- issue、branch、PR、commit の決まりは [CONTRIBUTING.md](./CONTRIBUTING.md)
- モデルの作り直しは `npx tsx train/build-production-model.ts`。追加の学習データの作り方は [train/silver/README.md](./train/silver/README.md)

## ライセンス

- コード：[MIT](./LICENSE)
- モデル（`model/model.json`）：**CC BY-SA 4.0**。商用利用できます。再配布や改変をするときは、下の 2 つへの帰属表示と、同じライセンスでの公開が必要です
  - [UD_Japanese-GSD](https://github.com/UniversalDependencies/UD_Japanese-GSD)（CC BY-SA 4.0）
  - 日本語 Wikipedia の本文（CC BY-SA 4.0。2023-11-01 のダンプ、[`wikimedia/wikipedia`](https://huggingface.co/datasets/wikimedia/wikipedia)）

学習データの詳細:

- Wikipedia の文には、[GiNZA](https://github.com/megagonlabs/ginza) 5 の `ja_ginza_electra`（MIT、Megagon Labs）で自動的にラベルを付けました
- 配布物に含まれるのは学習した重みだけです。Wikipedia の本文とラベルは含みません
- 評価には [UD_Japanese-PUD](https://github.com/UniversalDependencies/UD_Japanese-PUD)（CC BY-SA 3.0）も使っています。配布物には含みません
