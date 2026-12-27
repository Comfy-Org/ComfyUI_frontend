import { describe, expect, it, vi } from 'vitest'

const mockRegistryApiClient = vi.hoisted(() => ({
  get: vi.fn(),
  post: vi.fn(),
}))

vi.mock<unknown>(import('axios'), () => ({
  default: {
    create: vi.fn(() => mockRegistryApiClient),
    isAxiosError: vi.fn(() => false),
  },
}))

import { useComfyRegistryService } from '@/services/comfyRegistryService'

describe('useComfyRegistryService', () => {
  it.for([
    { case: 'null', nodeName: null },
    { case: 'undefined', nodeName: undefined },
    { case: 'an empty string', nodeName: '' },
    { case: 'the string "undefined"', nodeName: 'undefined' },
  ])('does not query for node name $case', async ({ nodeName }) => {
    const result = await Reflect.apply(
      useComfyRegistryService().inferPackFromNodeName,
      undefined,
      [nodeName],
    )

    expect(result).toBeNull()
    expect(mockRegistryApiClient.get).not.toHaveBeenCalled()
  })

  it('returns registry data for a valid node name', async () => {
    const expected = { id: 'pack-id' }
    mockRegistryApiClient.get.mockResolvedValueOnce({ data: expected })

    const result =
      await useComfyRegistryService().inferPackFromNodeName('KSampler')

    expect(result).toEqual(expected)
    expect(mockRegistryApiClient.get).toHaveBeenCalledExactlyOnceWith(
      '/comfy-nodes/KSampler/node',
      { signal: undefined },
    )
  })
})
