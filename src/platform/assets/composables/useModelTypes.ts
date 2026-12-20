import { createSharedComposable, useAsyncState } from '@vueuse/core'

import { api } from '@/scripts/api'

function formatDisplayName(folderName: string): string {
  const specialCases: Record<string, string> = {
    loras: 'LoRA',
    ipadapter: 'IP-Adapter',
    sams: 'SAM',
    clip_vision: 'CLIP Vision',
    animatediff_motion_lora: 'AnimateDiff Motion LoRA',
    animatediff_models: 'AnimateDiff Model',
    vae: 'VAE',
    sam2: 'SAM 2',
    controlnet: 'ControlNet',
    gligen: 'GLIGEN',
  }

  if (specialCases[folderName]) {
    return specialCases[folderName]
  }

  return folderName
    .split('_')
    .map((word) => word.charAt(0).toUpperCase() + word.slice(1))
    .join(' ')
}

interface ModelTypeOption {
  name: string
  value: string
}

const DISALLOWED_MODEL_TYPES = ['nlf'] as const

export const useModelTypes = createSharedComposable(() => {
  const {
    state: modelTypes,
    isReady,
    isLoading,
    error,
    execute,
  } = useAsyncState(
    async (): Promise<ModelTypeOption[]> => {
      const response = await api.getModelFolders()
      return response
        .filter(
          (folder) =>
            !DISALLOWED_MODEL_TYPES.includes(
              folder.name as (typeof DISALLOWED_MODEL_TYPES)[number],
            ),
        )
        .map((folder) => ({
          name: formatDisplayName(folder.name),
          value: folder.name,
        }))
        .sort((a, b) => a.name.localeCompare(b.name))
    },
    [] as ModelTypeOption[],
    {
      immediate: false,
      onError: (err) => {
        console.error('Failed to fetch model types:', err)
      },
    },
  )

  async function fetchModelTypes() {
    if (isLoading.value || (isReady.value && modelTypes.value.length > 0))
      return
    await execute()
  }

  return {
    modelTypes,
    isLoading,
    error,
    fetchModelTypes,
  }
})
