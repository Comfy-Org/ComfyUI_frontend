import { vi } from 'vitest'

import type { useMediaAssetActions as realUseMediaAssetActions } from '@/platform/assets/composables/useMediaAssetActions'

type MediaAssetActions = ReturnType<typeof realUseMediaAssetActions>

const mediaAssetActions = vi.mockObject<MediaAssetActions>(
  {
    downloadAssets: () => {},
    deleteAssets: async () => false,
    deleteAssetsWithOutcome: async () => 'cancelled' as const,
    copyJobId: async () => {},
    addWorkflow: async () => false,
    addToSelectedNode: () => false,
    copyFileName: async () => {},
    addMultipleToWorkflow: async () => {},
    openWorkflow: async () => false,
    openMultipleWorkflows: async () => {},
    exportWorkflow: async () => {},
    exportMultipleWorkflows: async () => {},
  },
  { spy: true },
)

export const useMediaAssetActions = vi.fn(() => mediaAssetActions)
