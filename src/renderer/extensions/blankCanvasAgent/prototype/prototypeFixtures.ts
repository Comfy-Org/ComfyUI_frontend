const MINUTE = 60_000
const HOUR = 60 * MINUTE
const DAY = 24 * HOUR

/** A returning user's saved workflows, as "time since last edit". */
export const SAMPLE_RECENTS: readonly {
  name: string
  editedAgo: number
  folder?: string
}[] = [
  { name: 'hero-shot-v4', editedAgo: 12 * MINUTE, folder: 'client/acme' },
  { name: 'rice-terraces-i2v', editedAgo: HOUR, folder: 'travel' },
  { name: 'product-relight', editedAgo: DAY, folder: 'client/acme' },
  { name: 'angles-sheet', editedAgo: 2 * DAY },
  { name: 'krea-street', editedAgo: 3 * DAY, folder: 'experiments' },
  { name: 'banana-with-batch', editedAgo: 4 * DAY },
  { name: 'terraces-i2v-cloud', editedAgo: 9 * DAY, folder: 'travel' },
  { name: 'portrait-upscale', editedAgo: 12 * DAY },
  { name: 'logo-vectorize', editedAgo: 16 * DAY, folder: 'client/acme' },
  { name: 'music-loop-sketch', editedAgo: 21 * DAY, folder: 'experiments' },
  { name: 'sneaker-turntable', editedAgo: 25 * DAY, folder: 'client/acme' },
  { name: 'storyboard-frames', editedAgo: 28 * DAY },
  { name: 'tea-label-mockup', editedAgo: 33 * DAY, folder: 'experiments' },
  { name: 'night-city-depth', editedAgo: 40 * DAY, folder: 'travel' },
  { name: 'voice-over-draft', editedAgo: 47 * DAY }
]

/** A query for each search state the selector can jump to. */
export const SAMPLE_QUERIES = {
  strongMatch: 'krea',
  partialMatch: 'anime portrait with soft window light',
  noMatch: 'knit a sweater pattern'
} as const

export type SampleQuery = keyof typeof SAMPLE_QUERIES
