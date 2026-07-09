import type { KuromojiToken } from 'kuromojin'

export type { KuromojiToken }

/** 文節: a bunsetsu is a run of tokens headed by one independent word plus its attached particles/auxiliaries. */
export interface Bunsetsu {
  /** index of this bunsetsu within the sentence */
  index: number
  /** tokens that make up this bunsetsu, in order */
  tokens: KuromojiToken[]
  /** surface text of the whole bunsetsu */
  surface: string
  /** index of the bunsetsu this one depends on (係り先). null for the root. */
  head: number | null
}
