import type { LocationQuery, Router } from 'vue-router'

import {
  capturePreservedQuery,
  clearPreservedQuery,
  hydratePreservedQuery,
} from '@/platform/navigation/preservedQueryManager'

export interface PreservedQueryDefinition {
  namespace: string
  keys: string[]
  requiredKey?: string
  stripAfterCapture?: boolean
  rejectRepeated?: true
  markEmpty?: true
}

function withAmbiguityMarked(
  query: LocationQuery,
  keys: string[],
  markEmpty: boolean,
): LocationQuery {
  const result = { ...query }
  for (const key of keys) {
    const value = result[key]
    const values = Array.isArray(value) ? value : [value]
    const isRepeated = values.length > 1
    const hasBareEntry =
      values.includes(null) || (markEmpty && values.includes(''))
    if (!isRepeated && !hasBareEntry) continue
    result[key] = values.map((entry) => entry ?? '').join(',') || ','
  }
  return result
}

function hasValue(value: LocationQuery[string] | undefined): boolean {
  return (Array.isArray(value) ? value : [value]).some(Boolean)
}

export const installPreservedQueryTracker = (
  router: Router,
  definitions: PreservedQueryDefinition[],
) => {
  router.beforeEach((to) => {
    const queryKeys = new Set(Object.keys(to.query))
    const keysToStrip = new Set<string>()

    definitions.forEach(
      ({
        namespace,
        keys,
        requiredKey,
        stripAfterCapture,
        rejectRepeated,
        markEmpty,
      }) => {
        hydratePreservedQuery(namespace)
        const presentKeys = keys.filter((key) => queryKeys.has(key))
        if (presentKeys.length === 0) return
        if (requiredKey && !queryKeys.has(requiredKey)) {
          clearPreservedQuery(namespace)
          return
        }
        const captureQuery = rejectRepeated
          ? withAmbiguityMarked(to.query, keys, markEmpty === true)
          : to.query
        if (
          rejectRepeated &&
          !presentKeys.some((key) => hasValue(captureQuery[key]))
        ) {
          clearPreservedQuery(namespace)
          return
        }
        capturePreservedQuery(namespace, captureQuery, keys, {
          merge: stripAfterCapture,
        })
        if (stripAfterCapture) {
          presentKeys.forEach((key) => keysToStrip.add(key))
        }
      },
    )

    if (keysToStrip.size === 0) return

    const cleanedQuery = { ...to.query }
    keysToStrip.forEach((key) => delete cleanedQuery[key])
    return { path: to.path, query: cleanedQuery, hash: to.hash }
  })
}
