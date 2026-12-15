# Algorithm

**English** | [日本語](./algorithm.ja.md)

1. Morphological analysis with [kuromojin](https://github.com/azu/kuromojin) (IPAdic)
2. Chunking into bunsetsu by a learned boundary classifier that has the rule-based chunker's decision among its features (see [Chunking](#chunking))
3. Dependency attachment by shift-reduce parsing. Japanese bunsetsu dependencies obey strong constraints — every dependency points rightward, dependencies never cross, and the sentence-final bunsetsu is the root. Each decision point (merge a bunsetsu into its stack neighbor or not) is scored by a **linear model trained with averaged passive-aggressive updates** (PA-I), in the family of Sassano's (2004) linear-time shift-reduce method
4. Features include POS, surface form, and inflection of the head and tail morphemes of both bunsetsu, particle identity (は, が, を, に, ...), the POS subcategory of those morphemes (which tells case, topic, conjunctive, and parallel particles apart), bucketed distance, intervening commas and brackets, dynamic partial-tree information (e.g. the particle set of dependents already attached to a candidate head), and conjunctions of these. On top of the hand-written conjunctions, **every pair of first-order features** is a feature too, as in CaboCha and Lindera, together with features of the next candidate head (the tail conjugation form of the bunsetsu right of the candidate, and whether the candidate ends in a comma).
5. Weights are stored by **feature hashing**: a feature string goes to `fnv1a(string) & (2^18 − 1)`, a pair goes to a mix of the hashes of its two features, and the table holds Int8 weights with one scale factor. Training runs in the hashed space, so the model adapts to collisions. `model/model.json` carries the table as base64; `loadParser({ model })` also accepts the binary form and the string-keyed JSON of earlier versions
6. Bunsetsu still unattached at the end of the sentence are force-merged into the final bunsetsu (detectable via `confidence.forced`)

## Chunking

Bunsetsu boundaries follow GSD's `BunsetuBILabel`. Where IPAdic and GSD's UniDic-based analysis disagree on what a word is, the chunker follows GSD, because that is what the parser is trained and scored on.

**Rules.** `chunk()` is rule-based and usable on its own. A token starts a new bunsetsu when it is an independent word (verb, adjective, noun, adverb, adnominal, conjunction, interjection, prefix; not 非自立 or 接尾), except directly after a prefix and inside a run of nouns. On top of that:

1. する directly after a サ変接続 noun stays in the noun's bunsetsu (解析する).
2. So do する after any other noun (数値化して) and できる / 出来る after a noun (解決できる).
3. Half-width `,` `!` `?`, which IPAdic tags 名詞-サ変接続, are punctuation: they attach to the bunsetsu before them and do not join the noun after them.
4. An opening bracket starts a bunsetsu, and the word after it stays with the bracket (「高台に).
5. Nouns joined by ・ or a space are one bunsetsu (ピート・サンプラスが, Red Hatを).
6. A 非自立 noun (a formal noun such as こと, もの, ため, とき) starts a bunsetsu, except の, ん, よう, 以上, 以外, みたい, and except directly after a noun. After の or a 連体詞 every 非自立 noun starts one (以下の|ような). A noun after a formal noun does not join it (ため|中止した).
7. Functional expressions stay in the bunsetsu before them: ことができる, ことがある, ことになる, こととなる, こともある after a verb or auxiliary; によると; かもしれない; つつある; にもかかわらず; ではある / ではない.
8. ために, ための, and 際に directly after a verb or auxiliary stay in its bunsetsu (勝つために).

**Learned boundary classifier.** `loadParser()` and `parse()` chunk with an averaged perceptron stored in `model.json` under the `chunker` key. For each token after the first it decides whether the token starts a bunsetsu. Its features are the POS, `pos_detail_1`, conjugated form, and surface form of the tokens from two before to one after; the pairs (POS of the previous token, POS of the token) and (`pos_detail_1` of the previous token, POS of the token); and whether the rules above start a bunsetsu at that token. Surface forms seen fewer than 3 times in training produce no surface feature. `boundaryFeatures` in `src/chunker-model.ts` is the only place these features are computed. A model without the `chunker` key, or `loadParser({ chunker: 'rules' })`, falls back to the rules. The comparison that led to this default is in [evaluation.md](./evaluation.md#chunker).

## Training data

The attachment model is trained on UD_Japanese-GSD train (7,024 of 7,050 sentences) plus 48,201 sentences of Japanese Wikipedia (the 20231101 dump as distributed in the Hugging Face dataset `wikimedia/wikipedia`, text under CC BY-SA 4.0), labeled automatically by GiNZA 5 with the model `ja_ginza_electra` (MIT license, Megagon Labs). Sentences whose text appears in GSD or PUD were removed before labeling. The Wikipedia text and the labels are not redistributed; only the trained weights are.

Both kinds of sentence go through the same [gold conversion](./evaluation.md#gold-conversion) and form one training set. PA-I runs for up to 20 epochs, and the epoch with the best UAS on GSD dev is kept. The boundary classifier is trained on GSD train alone. The measurements that led to the silver data are in [evaluation.md](./evaluation.md#silver-data-from-a-stronger-parser-3).

## Limitations

- Input is assumed to be a single sentence (sentence splitting is up to the caller)
- Morphological analysis depends on the IPAdic tagset (UniDic and other dictionaries are not supported)
- Structures that violate the rightward/non-crossing/single-root constraints (e.g. inversion) cannot be represented
