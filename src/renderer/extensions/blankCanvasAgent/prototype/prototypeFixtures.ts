/**
 * DES-1383 PROTOTYPE ONLY. Sample data for the review state selector, so
 * reviewers can see each state without setting up real workflows. Delete
 * this folder before the production PRs.
 */
const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** A returning user's saved workflows, as "time since last edit". */
export const SAMPLE_RECENTS = [
  { name: 'hero-shot-v4', editedAgo: 12 * MINUTE },
  { name: 'rice-terraces-i2v', editedAgo: HOUR },
  { name: 'product-relight', editedAgo: DAY },
  { name: 'portrait-cleanup', editedAgo: 3 * DAY },
  { name: 'logo-upscale', editedAgo: 9 * DAY }
] as const

/** A query for each search state the selector can jump to. */
export const SAMPLE_QUERIES = {
  strongMatch: 'krea 2 text to image',
  partialMatch: 'anime portrait with soft window light',
  noMatch: 'knit a sweater pattern'
} as const

export type SampleQuery = keyof typeof SAMPLE_QUERIES
