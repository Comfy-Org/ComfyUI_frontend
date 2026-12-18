/** Each served version's name, as in `/comfy/api/<name>.js` and the backend's version_list.py; each module exports `comfy`. */
export const VERSION_NAMES = ['v4'] as const

/** A separate, deprecated helper module. It is never an API version. */
export const V4_MIGRATION = 'v4_migration'
