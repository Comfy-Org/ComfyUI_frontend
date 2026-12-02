const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** A returning user's saved workflows, as "time since last edit". */
export const SAMPLE_RECENTS = [
  { name: 'hero-shot-v4', editedAgo: 12 * MINUTE },
  { name: 'rice-terraces-i2v', editedAgo: HOUR },
  { name: 'product-relight', editedAgo: DAY },
  { name: 'angles-sheet', editedAgo: 2 * DAY },
  { name: 'krea-street', editedAgo: 3 * DAY },
  { name: 'banana-with-batch', editedAgo: 4 * DAY },
  { name: 'terraces-i2v-cloud', editedAgo: 9 * DAY }
] as const

/** A query for each search state the selector can jump to. */
export const SAMPLE_QUERIES = {
  strongMatch: 'krea',
  partialMatch: 'anime portrait with soft window light',
  noMatch: 'knit a sweater pattern'
} as const

export type SampleQuery = keyof typeof SAMPLE_QUERIES
