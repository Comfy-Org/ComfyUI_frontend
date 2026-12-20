import { describe, expect, it, vi } from 'vitest'

import { useTelemetry } from '@comfyorg/telemetry'

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: false,
}))

describe('useTelemetry', () => {
  it('should return null when not in cloud distribution', () => {
    const provider = useTelemetry()

    expect(provider).toBeNull()
  })

  it('should return null consistently for OSS builds', () => {
    const provider1 = useTelemetry()
    const provider2 = useTelemetry()

    expect(provider1).toBeNull()
    expect(provider2).toBeNull()
  })
})
