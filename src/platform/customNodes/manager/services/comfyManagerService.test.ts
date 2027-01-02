import type { InternalAxiosRequestConfig } from 'axios'
import axios, { AxiosError } from 'axios'
import { describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'

import { useManagerState } from '@/platform/customNodes/manager/composables/useManagerState'
import { api } from '@/scripts/api'

vi.mock(import('axios'), { spy: true })
vi.mock(import('@/scripts/api'))
vi.mock(import('@/platform/customNodes/manager/composables/useManagerState'))

const requestedUrl = vi.fn<(url: string) => void>()
const answeredStatus = vi.fn(() => 200)
const answeredBody = vi.fn<() => unknown>(() => '')

async function answer(config: InternalAxiosRequestConfig) {
  requestedUrl(axios.getUri(config))
  const response = {
    data: answeredBody(),
    status: answeredStatus(),
    statusText: '',
    headers: {},
    config,
  }
  if (response.status < 400) return response
  throw new AxiosError(
    `Request failed with status code ${response.status}`,
    AxiosError.ERR_BAD_REQUEST,
    config,
    null,
    response,
  )
}

vi.mocked(axios.create).mockImplementationOnce((config) =>
  axios.create({ ...config, adapter: answer }),
)

const { useComfyManagerService } =
  await import('@/platform/customNodes/manager/services/comfyManagerService')

type ManagerService = ReturnType<typeof useComfyManagerService>
type ManagerRequest = (service: ManagerService) => Promise<unknown>

describe('useComfyManagerService', () => {
  it('sends the request to the API base configured after import', async () => {
    api.api_base = '/changed-base'
    vi.mocked(useManagerState()).isNewManagerUI = computed(() => true)

    await useComfyManagerService().listInstalledPacks()

    expect(requestedUrl).toHaveBeenCalledWith(
      '/changed-base/api/v2/customnode/installed',
    )
  })

  it.for<[string, ManagerRequest]>([
    ['a queued task', (service) => service.updatePack({ node_name: 'pack' })],
    ['the start of the queue', (service) => service.startQueue()],
    ['an update of all packs', (service) => service.updateAllPacks()],
    ['an update of ComfyUI', (service) => service.updateComfyUI()],
    ['a restart', (service) => service.rebootComfyUI()],
    ['the queue status', (service) => service.getQueueStatus()],
  ])(
    'does not name a cause for a 403 the server leaves unexplained on %s',
    async ([, request]) => {
      vi.mocked(useManagerState()).isNewManagerUI = computed(() => true)
      answeredStatus.mockReturnValue(403)
      const service = useComfyManagerService()

      expect(await request(service)).toBeNull()

      expect(service.error.value).toBe(
        'Forbidden: The server refused this request. Check the terminal logs.',
      )
    },
  )

  it.for<[string, ManagerRequest]>([
    ['a queued task', (service) => service.updatePack({ node_name: 'pack' })],
    ['the queue status', (service) => service.getQueueStatus()],
  ])(
    'reports the reason the server gives for a 403 on %s',
    async ([, request]) => {
      vi.mocked(useManagerState()).isNewManagerUI = computed(() => true)
      answeredStatus.mockReturnValue(403)
      answeredBody.mockReturnValue({ message: 'Blocked by the gateway' })
      const service = useComfyManagerService()

      await request(service)

      expect(service.error.value).toBe('Blocked by the gateway')
    },
  )

  it.for<[string, unknown]>([
    ['an empty message', { message: '' }],
    ['a message that is not text', { message: { detail: 'blocked' } }],
    ['a null body', null],
  ])('does not name a cause for a 403 with %s', async ([, body]) => {
    vi.mocked(useManagerState()).isNewManagerUI = computed(() => true)
    answeredStatus.mockReturnValue(403)
    answeredBody.mockReturnValue(body)
    const service = useComfyManagerService()

    await service.updatePack({ node_name: 'pack' })

    expect(service.error.value).toBe(
      'Forbidden: The server refused this request. Check the terminal logs.',
    )
  })

  it.for<[number, string, ManagerRequest, string]>([
    [
      401,
      'an update of all packs',
      (service) => service.updateAllPacks(),
      'Unauthorized: ComfyUI-Manager job queue is busy',
    ],
    [
      404,
      'a queued task',
      (service) => service.updatePack({ node_name: 'pack' }),
      'Not Found: Task could not be queued',
    ],
  ])(
    'keeps the message of a %i on %s',
    async ([status, , request, message]) => {
      vi.mocked(useManagerState()).isNewManagerUI = computed(() => true)
      answeredStatus.mockReturnValue(status)
      const service = useComfyManagerService()

      await request(service)

      expect(service.error.value).toBe(message)
    },
  )
})
