import { describe, expect, it } from 'vitest'

import {
  getLegacyExtensionSnapshot,
  getNamespacedExtensionEntry,
  hydrateExtensionPayload,
  NODE_CANONICAL_FIELDS,
  runExtensionSerializeHook,
  setNamespacedExtensionEntry
} from '@/lib/litegraph/src/extensionPersistence'

describe('extensionPersistence namespaced component helpers', () => {
  it('preserves unloaded-pack opaque entries alongside dynamic component writes across save/reload', () => {
    const node = {}
    hydrateExtensionPayload(
      node,
      {
        id: 1,
        type: 'KSampler',
        legacyV1Flag: true,
        extensions: {
          'unloaded-pack.state': { version: 2, opaque: [1, 2, 3] }
        }
      },
      NODE_CANONICAL_FIELDS
    )

    expect(getLegacyExtensionSnapshot(node)).toEqual({ legacyV1Flag: true })
    expect(getNamespacedExtensionEntry(node, 'unloaded-pack.state')).toEqual({
      version: 2,
      opaque: [1, 2, 3]
    })

    expect(
      setNamespacedExtensionEntry(node, 'active-pack.tag', { label: 'hero' })
    ).toBe(true)

    const canonical: {
      id: number
      type: string
      extensions?: Record<string, unknown>
    } = { id: 1, type: 'KSampler' }
    const serialized = runExtensionSerializeHook(
      node,
      canonical,
      NODE_CANONICAL_FIELDS
    )

    expect(serialized.extensions).toEqual({
      'unloaded-pack.state': { version: 2, opaque: [1, 2, 3] },
      'active-pack.tag': { label: 'hero' },
      legacyV1Flag: true
    })

    expect(
      setNamespacedExtensionEntry(node, 'active-pack.tag', undefined)
    ).toBe(true)
    expect(getNamespacedExtensionEntry(node, 'active-pack.tag')).toBeUndefined()
    expect(getNamespacedExtensionEntry(node, 'unloaded-pack.state')).toEqual({
      version: 2,
      opaque: [1, 2, 3]
    })
  })
})
