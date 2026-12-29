import { describe, expect, it } from 'vitest'

import { assetItemSchema } from './schema'

describe('assetItemSchema', () => {
  const ossAsset = {
    id: 'oss-asset-1',
    name: 'model.safetensors',
    created_at: '2026-01-01T00:00:00',
    updated_at: '2026-01-01T00:00:00',
  }

  it('parses an OSS-style asset without can_modify', () => {
    const parsed = assetItemSchema.parse(ossAsset)

    expect(parsed.id).toBe('oss-asset-1')
    expect(parsed.can_modify).toBeUndefined()
  })

  it('preserves can_modify when present as false', () => {
    const parsed = assetItemSchema.parse({
      ...ossAsset,
      can_modify: false,
    })

    expect(parsed.can_modify).toBe(false)
  })
})
