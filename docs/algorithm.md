# Algorithm

**English** | [日本語](./algorithm.ja.md)

1. Morphological analysis with [kuromojin](https://github.com/azu/kuromojin) (IPAdic)
2. Rule-based chunking into bunsetsu using IPAdic part-of-speech tags (independent words start a new bunsetsu; function words, suffixes, and punctuation attach to the previous one; compound nouns merge)
3. Dependency attachment by shift-reduce parsing. Japanese bunsetsu dependencies obey strong constraints — every dependency points rightward, dependencies never cross, and the sentence-final bunsetsu is the root. Each decision point (merge a bunsetsu into its stack neighbor or not) is scored by an **averaged-perceptron linear model**, in the family of Sassano's (2004) linear-time shift-reduce method
4. Features include POS, surface form, and inflection of the head and tail morphemes of both bunsetsu, particle identity (は, が, を, に, ...), bucketed distance, intervening commas and brackets, dynamic partial-tree information (e.g. the particle set of dependents already attached to a candidate head), and conjunctions of these. Surface forms seen fewer than 3 times in training are collapsed into a shared bucket to curb vocabulary overfitting
5. Bunsetsu still unattached at the end of the sentence are force-merged into the final bunsetsu (detectable via `confidence.forced`)

## Limitations

- Input is assumed to be a single sentence (sentence splitting is up to the caller)
- Morphological analysis depends on the IPAdic tagset (UniDic and other dictionaries are not supported)
- Structures that violate the rightward/non-crossing/single-root constraints (e.g. inversion) cannot be represented
