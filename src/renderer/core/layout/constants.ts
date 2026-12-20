export const QUADTREE_CONFIG = {
  DEFAULT_BOUNDS: {
    x: -10000,
    y: -10000,
    width: 20000,
    height: 20000,
  },
  MAX_DEPTH: 6,
  MAX_ITEMS_PER_NODE: 4,
} as const

export const PERFORMANCE_CONFIG = {
  CHANGE_DETECTION_INTERVAL: 16,
  SPATIAL_CACHE_TTL: 1000,
  SPATIAL_CACHE_MAX_SIZE: 100,
  BATCH_UPDATE_DELAY: 4,
} as const

export const ACTOR_CONFIG = {
  USER_PREFIX: 'user-',
  ID_LENGTH: 9,
} as const
