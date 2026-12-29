import type { InternalAxiosRequestConfig } from 'axios'
import axios from 'axios'
import { describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'

import { useManagerState } from '@/platform/customNodes/manager/composables/useManagerState'
import { api } from '@/scripts/api'

vi.mock(import('axios'), { spy: true })
vi.mock(import('@/scripts/api'))
vi.mock(import('@/platform/customNodes/manager/composables/useManagerState'))

const requestedUrl = vi.fn<(url: string) => void>()

async function captureRequestUrl(config: InternalAxiosRequestConfig) {
  requestedUrl(axios.getUri(config))
  return { data: {}, status: 200, statusText: 'OK', headers: {}, config }
}

vi.mocked(axios.create).mockImplementationOnce((config) =>
  axios.create({ ...config, adapter: captureRequestUrl }),
)

const { useComfyManagerService } =
  await import('@/platform/customNodes/manager/services/comfyManagerService')

describe('useComfyManagerService', () => {
  it('sends the request to the API base configured after import', async () => {
    api.api_base = '/changed-base'
    vi.mocked(useManagerState()).isNewManagerUI = computed(() => true)

    await useComfyManagerService().listInstalledPacks()

    expect(requestedUrl).toHaveBeenCalledWith(
      '/changed-base/api/v2/customnode/installed',
    )
  })
})
