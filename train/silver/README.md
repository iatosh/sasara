# Silver data

Sentences labeled by a stronger parser, used as extra training data (issue #3). Everything here runs offline, in Python, and is not part of the package. The text and the labels live in `train/data/silver/`, which git ignores; neither is redistributed.

## Sources

| What | Source | License |
|---|---|---|
| Text | Japanese Wikipedia, dump of 2023-11-01, shard `20231101.ja/train-00007-of-00015.parquet` of the Hugging Face dataset `wikimedia/wikipedia` | CC BY-SA 4.0 |
| Labels | GiNZA 5.3.1 with the model `ja_ginza_electra` 5.3.1 (Megagon Labs) | MIT |

GiNZA writes CoNLL-U with `BunsetuBILabel` in MISC, the form of UD_Japanese-GSD, so its output goes through the same conversion as gold (`train/corpus.ts`).

## Steps

```sh
uv venv --python 3.11 .venv
uv pip install --python .venv/bin/python ginza ja_ginza_electra pyarrow

mkdir -p train/data/silver && cd train/data/silver
curl -L -o jawiki-20231101-07.parquet \
  https://huggingface.co/datasets/wikimedia/wikipedia/resolve/main/20231101.ja/train-00007-of-00015.parquet

# 1,100,000 sentences, one per line, in a seeded shuffle. Sentences whose text is in GSD or PUD are left out.
python -I ../../silver/extract.py jawiki-20231101-07.parquet wiki.txt 1100000 \
  ../ja_gsd-ud-train.conllu ../ja_gsd-ud-dev.conllu ../ja_gsd-ud-test.conllu ../ja_pud-ud-test.conllu

# The 50,000 sentences the shipped model is trained on. -d: one line is one sentence.
head -n 50000 wiki.txt | OMP_NUM_THREADS=1 ginza -m ja_ginza_electra -d -f conllu > w-00.conllu
```

`python` and `ginza` are the ones in `.venv/bin`. One GiNZA process labels about 45 sentences a second on an Apple M-series CPU; run one process per file to label more in parallel.

`extract.py` keeps a sentence when it ends in 。, is 15 to 120 characters long, contains hiragana, has balanced brackets, and has no character outside kana, kanji, alphanumerics, and common punctuation. It found 1,547,758 such sentences in the shard and dropped 620 that are also in GSD or PUD.

## Training

```sh
npx tsx train/build-production-model.ts          # the shipped model: GSD train + w-00.conllu
npx tsx train/train-silver.ts out.model 200000 train/data/silver/w-*.conllu epochs=12   # experiments
```

`train/train-silver.ts` prints dev, test, and PUD scores for the model it writes. Its options are in the file's header. Results are in [docs/evaluation.md](../../docs/evaluation.md).
