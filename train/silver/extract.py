"""Turn a Japanese Wikipedia parquet shard into one sentence per line.

Usage:
    python extract.py <shard.parquet> <out.txt> <count> <exclude.conllu>...

Sentences whose text appears in any of the given CoNLL-U files (the
evaluation sets) are dropped, so that no silver sentence is an evaluation
sentence. The output order is a seeded shuffle.
"""

import random
import re
import sys

import pyarrow.parquet as pq

MIN_CHARS = 15
MAX_CHARS = 120
SEED = 1

# Whole-line filters: headings, lists, and lines that are not prose.
ALLOWED = re.compile(r"^[぀-ヿ一-鿿々ー0-9A-Za-z０-９Ａ-Ｚａ-ｚ、。・「」『』（）()\-,.% 　:：/〜~]+$")
HAS_KANA = re.compile(r"[぀-ゟ]")


def sentences(text: str):
    for line in text.split("\n"):
        line = line.strip()
        if not line.endswith("。"):
            continue
        for part in re.findall(r"[^。]+。", line):
            s = part.strip()
            if not (MIN_CHARS <= len(s) <= MAX_CHARS):
                continue
            if not ALLOWED.match(s) or not HAS_KANA.search(s):
                continue
            if s.count("「") != s.count("」") or s.count("（") != s.count("）") or s.count("(") != s.count(")"):
                continue
            yield s


def main() -> None:
    shard, out, count = sys.argv[1], sys.argv[2], int(sys.argv[3])
    excluded: set[str] = set()
    for path in sys.argv[4:]:
        with open(path, encoding="utf-8") as f:
            excluded.update(line[9:].strip() for line in f if line.startswith("# text = "))

    seen: set[str] = set()
    dropped = 0
    table = pq.read_table(shard, columns=["text"])
    for article in table.column("text").to_pylist():
        for s in sentences(article):
            if s in excluded:
                dropped += 1
            else:
                seen.add(s)

    pool = sorted(seen)
    random.Random(SEED).shuffle(pool)
    with open(out, "w", encoding="utf-8") as f:
        for s in pool[:count]:
            f.write(s + "\n")
    print(f"{len(pool)} sentences found, {dropped} dropped as evaluation text, {min(count, len(pool))} written")


if __name__ == "__main__":
    main()
