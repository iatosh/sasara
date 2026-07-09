# 日本語係り受け解析npmパッケージ「sasara」実装計画

## Context

textlint-rule-preset-ja-ttlab のH層ルール（L-09主語一致・H-09複文・H-10それぞれ欠落・S-05連用形の高度化）には文節係り受け解析が必要だが、npmエコシステムに係り受け解析ライブラリは存在しない（形態素解析=kuromoji止まり。Web検索で確認済み）。CaboCha/GiNZA等はPython/C++依存。ユーザーはnpm完結・ブラウザ動作・非商用を条件に、**フルパーサを独立npmパッケージとして自作する**ことを決定した。

日本語の文節係り受けは「必ず後方に係る・交差しない・最終文節が根」という強い制約があり、線形分類器＋古典素性で精度89〜91%に届くことが実証済み（Sassano 2004, 工藤・松本 2002）。ニューラル不要でモデルは1MB未満に収まる。

**決定済み事項**（ユーザー確認済み）:
- パッケージ名候補: **sasara**（簓。ChaSen=茶筅の系譜、Sassanoアルゴリズムとの掛詞。npm上で空きを確認済み）。対案 renkon は既存のリアクティブフレームワーク Renkon (yoshikiohshima/renkon) と衝突するため非推奨
- **ライセンス**: UD_Japanese-GSD は v2.6 以降 CC BY-SA 4.0（Megagon Labs再整備）。**商用利用可**（帰属表示＋継承が条件）。コードはMIT、学習済み model.json はGSD派生物として CC BY-SA 4.0 で配布し README に帰属表示
- **開発スタイル**: TDD（red-green-refactor）で進める。チャンカー・パーサ・align等は仕様がテストで書きやすい題材。パッケージ設定・ビルド・公開周りは `ts-library` スキル（インストール済み）に従う
- 新規リポジトリ `~/Workspace/sasara/`
- v1は線形モデル（平均化パーセプトロン）。attention系はv2の差し替え候補として設計だけ担保
- 学習パイプラインも全部TypeScript（Node完結、自動微分不要なので現実的）
- 学習データはUD_Japanese-GSD（CC BY-SA 4.0）で完結。京大コーパスはユーザーの手元での性能チェック用（リポジトリには含めない）
- WebGPUは使わない（文節数10〜20の規模ではJS計算がマイクロ秒オーダー。支配項はkuromoji側）

## アーキテクチャ

```
テキスト → kuromojin（形態素解析・IPAdic）
        → 文節チャンカー（ルールベース）
        → 係り受け判定（Sassano線形時間シフトリデュース ＋ ScoringModel）
        → Bunsetsu[]（head index付き）
```

- `ScoringModel` インターフェース（文節ペア素性→スコア）を切り、v1線形モデル/v2 biaffineを差し替え可能にする
- 形態素解析は preset と同じ **kuromojin**（kuromojiのPromiseラッパー、textlint-ja標準）を使用

## リポジトリ構成

```
~/Workspace/sasara/
  package.json            # main: lib/, mocha + ts-node + Biome（presetと同一構成）
  tsconfig.json
  biome.json
  src/
    index.ts              # 公開API: loadParser(), parser.parse(text)
    chunker.ts            # 形態素列→文節列（ルールベース）
    parser.ts             # シフトリデュース＋制約（後方係り・非交差・最終文節=根）
    features.ts           # 文節ペア素性抽出（学習・推論で共用）
    model.ts              # ScoringModel IF、線形モデル実装、model.json ロード
    types.ts              # Bunsetsu, KuromojiToken 型
    cli.ts                # 動作確認用CLI（係り受け木をテキスト表示）
  model/model.json        # 学習済み重み（パッケージに同梱）
  train/
    download-gsd.ts       # UD_Japanese-GSD の .conllu 取得
    gold.ts               # UD単語レベル木 → 文節境界＋文節係り受けの導出
    align.ts              # 生文をkuromojiで再解析し文字オフセットで正解を射影
    train.ts              # 平均化パーセプトロン学習 → model.json 出力
    evaluate.ts           # UAS・文節境界F1（GSD test）／京大コーパス用ローカル評価も同IF
  test/
    chunker.test.ts
    parser.test.ts
```

## 実装フェーズ

### Phase 1: 骨格＋文節チャンカー＋ルールベースライン
0. `ts-library` スキルを読み、scaffold（exports設定・ビルドツール・dual ESM/CJS）はスキルの推奨に従う。テストランナーもスキル推奨を優先（なければ mocha + ts-node）
1. リポジトリ scaffold（biome は preset の設定を流用）。以降チャンカー・パーサはTDD：先にテスト（正解文節境界・正解係り先）を書いてから実装
2. **文節チャンカー**（IPAdic品詞ベースのルール）:
   - 自立語（動詞・形容詞・名詞・副詞・連体詞・接続詞・感動詞・接頭詞）で新文節を開始
   - 付属語（助詞・助動詞・「非自立」・接尾）は直前の文節に付加
   - 連続する名詞（複合名詞）は同一文節、句読点・記号は直前の文節に付加
3. **ルールベース係り受け**（ベースライン兼フォールバック）: 「右側で最も近い、係り先になれる品詞の文節に係る」＋制約充足。この時点で動くパーサとして成立させる（精度75%前後想定）
4. チャンカーの単体テスト（手作り文で文節境界を検証）、CLIで目視確認

### Phase 2: GSD学習データパイプライン
1. `download-gsd.ts`: UD_Japanese-GSD の train/dev/test conllu を取得
2. `gold.ts`: 文節正解の導出。MISC列に文節ラベル（BunsetuBILabel等）があればそれを使用、なければUD単語レベルの係り受け木から決定的に導出（**GiNZAの `bunsetu_spans` のロジックを変換仕様の参照実装とする**。GiNZAはMIT・GSD学習なので答え合わせに最適）
3. `align.ts`: GSDの生文をkuromoji（IPAdic）で再解析し、文字オフセットで文節境界・係り受けを射影。**UniDic短単位とIPAdicの分かち書き不整合があるため、整合しない文は捨てて破棄率をレポート**（破棄率が2割を超えるようなら境界緩和ルールを追加）

### Phase 3: 線形モデル学習＋評価
1. `features.ts`: 古典素性 — 係り元/係り先の主辞品詞・基本形、機能語（末尾助詞・助動詞）の表層/品詞/活用形、文節間距離バケット（1 / 2–5 / 6+）、間の読点有無、括弧内外、係り先が文末か
2. `train.ts`: シフトリデュースの各判定を教師信号にした平均化パーセプトロン（~20 epoch、シャッフル）。低重み素性を刈ってJSON出力（目標 <1MB）
3. `evaluate.ts`: GSD testで **UAS ≥ 88%・文節境界F1 ≥ 97%** を目標。ルールベースラインとの差分も出す
4. 京大コーパス評価: 同じevaluate IFでローカルパス指定で実行可能に（コーパス自体はコミットしない）

### Phase 4: パッケージ仕上げ
1. API確定: `const parser = await loadParser(options); const bunsetsu = await parser.parse(text);`（トークン列を渡すsync版も用意 — textlint内でkuromojin結果を再利用するため）
2. README（インストール・API・精度・GSDのCC BY-SA 4.0帰属表示・非商用注記なしのMITコード）
3. ブラウザ対応確認（kuromoji辞書のパス指定をoptionsで注入可能に）
4. パッケージ名を決めてリネーム → npm公開はユーザー判断

### 後続（本計画のスコープ外、別プランで）
- textlint-rule-preset-ja-ttlab のH層ルール（L-09/H-09/H-10/S-05改良）でこのパーサを利用
- v2: ScoringModel差し替えで小型biaffineスコアラー（必要になったら）

## 検証方法

- `npm test`: チャンカー・パーサの単体テスト（mocha）
- `npx ts-node train/evaluate.ts`: GSD testのUAS/F1を出力（Phase 3のゲート: UAS ≥ 88%）
- `npx ts-node src/cli.ts "太郎は花子が読んでいる本を次郎に渡した。"`: 係り受け木の目視確認
- ユーザーの京大コーパスでのローカル評価（任意）

## リスクと対応

- **分かち書き不整合（最大のリスク）**: GSD(UniDic基準)とkuromoji(IPAdic)の境界ズレ。→ align.tsで破棄率を計測し、高すぎる場合は「文節境界が形態素境界に一致する文のみ採用」から「境界スナップ」へ緩和
- **GSDのMISC列に文節ラベルがない場合**: UD木からの導出ルール（GiNZA参照）で対応。導出の妥当性はGiNZA出力とのサンプル突き合わせで確認
- **精度が88%に届かない場合**: 素性追加（主辞の語彙素性、直前文節の係り先）で+1〜2%の余地。それでも不足ならv2（biaffine）を前倒し
