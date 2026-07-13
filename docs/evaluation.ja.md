# 評価

[English](./evaluation.md) | **日本語**

## データセットと評価規約

UD_Japanese-GSD（train 7,050文）で学習し、GSD test と、ドメイン外の UD_Japanese-PUD（ニュース・Wikipedia由来のパラレルコーパス）で評価しています。

kuromoji とのトークン化不整合があった文は評価から除外しています（GSD test 543文中507文、PUD 1,000文中951文で評価）。学習済みモデル `model.json` は 560,048 bytes です。

## 精度

| データセット | UAS（係り先正解率、root除外） | 文節境界 F1 |
|---|---|---|
| GSD test | **83.31%** | 87.15%（P=84.71% / R=89.74%） |
| PUD（ドメイン外） | **81.41%** | 89.77%（P=86.30% / R=93.52%） |

> [!IMPORTANT]
> UAS は正解の文節境界（gold segmentation）を前提とした、係り先決定パーサ単体の精度です。文節境界 F1 はチャンカーが実際にどれだけ正しく文節分割できるかを表す別指標で、両方の誤りを含む end-to-end（自動チャンク→パース）の精度はこれらより低くなります。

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
