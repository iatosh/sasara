# Evaluation

**English** | [日本語](./evaluation.ja.md)

## Dataset and conventions

Trained on UD_Japanese-GSD (7,050 training sentences), evaluated on the GSD test set and on UD_Japanese-PUD (an out-of-domain parallel corpus of news and Wikipedia text).

Sentences whose tokenization is inconsistent with kuromoji are excluded from evaluation (507 of 543 GSD test sentences; 951 of 1,000 PUD sentences). The trained `model.json` is 560,048 bytes.

## Accuracy

| Dataset | UAS (head accuracy, root excluded) | Bunsetsu boundary F1 |
|---|---|---|
| GSD test | **83.31%** | 87.15% (P=84.71% / R=89.74%) |
| PUD (out-of-domain) | **81.41%** | 89.77% (P=86.30% / R=93.52%) |

> [!IMPORTANT]
> UAS is measured against gold bunsetsu segmentation, i.e. it is the accuracy of the attachment parser alone. Boundary F1 is a separate metric for the chunker. End-to-end accuracy (automatic chunking followed by parsing) is lower than either number, since it compounds both error sources.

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
