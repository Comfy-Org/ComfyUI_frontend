import { vi } from 'vitest'

import type {
  getStoredOutputIdentity as GetStoredOutputIdentity,
  isImageCompareCopy as IsImageCompareCopy,
  resolveOutputAssetItems as ResolveOutputAssetItems
} from '@/platform/assets/adapters/outputAssetResolver'

export const resolveOutputAssetItems = vi.fn<typeof ResolveOutputAssetItems>(
  async () => []
)

export const getStoredOutputIdentity = vi.fn<typeof GetStoredOutputIdentity>(
  () => undefined
)

export const isImageCompareCopy = vi.fn<typeof IsImageCompareCopy>(() => false)
