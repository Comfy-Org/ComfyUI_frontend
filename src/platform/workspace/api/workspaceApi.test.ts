import { setTelemetryRegistry } from '@comfyorg/telemetry'
import { TelemetryRegistry } from '@comfyorg/telemetry/TelemetryRegistry'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'

import type {
  BillingOpStatusResponse,
  SavedPaymentMethod
} from '@comfyorg/billing-core'

const { mockAxiosInstance } = vi.hoisted(() => ({
  mockAxiosInstance: {
    get: vi.fn(),
    post: vi.fn(),
    put: vi.fn(),
    patch: vi.fn(),
    delete: vi.fn(),
    interceptors: { request: { use: vi.fn() }, response: { use: vi.fn() } }
  }
}))

vi.mock<unknown>(import('axios'), () => ({
  default: {
    create: vi.fn(() => mockAxiosInstance),
    isAxiosError: vi.fn((err: unknown) => {
      return (
        err !== null &&
        typeof err === 'object' &&
        'isAxiosError' in err &&
        (err as Record<string, unknown>).isAxiosError === true
      )
    })
  }
}))

vi.mock(import('@/i18n'))

vi.mock(import('@/platform/remote/ingest/ingestApiUrl'), () => ({
  ingestApiUrl: (path: string) => `/api${path}`
}))

import { workspaceApi } from './workspaceApi'
import { billingApi } from '@/platform/billing/api/billingApi'
import { setIngestApiAuth } from '@/platform/remote/ingest/ingestApi'
import type { IngestApiAuth } from '@/platform/remote/ingest/ingestApi'
import { NoWorkspaceAccessError } from '@/platform/remote/ingest/ingestApiError'
const auth = {
  getWorkspaceAuthHeader: vi.fn<IngestApiAuth['getWorkspaceAuthHeader']>(),
  getFirebaseAuthHeader: vi.fn<IngestApiAuth['getFirebaseAuthHeader']>(),
  attachRetryInterceptor: vi.fn()
}

beforeEach(() => {
  setIngestApiAuth(auth)
})

const AUTH_HEADER = { Authorization: 'Bearer test-token' } as const

function modelEntryBody(status: string) {
  return {
    id: 'model-1',
    filename: 'my_style_v2.safetensors',
    sizeBytes: 12,
    status,
    type: 'loras'
  }
}

function parsedModelEntry(status: string) {
  return { ...modelEntryBody(status), sizeBytes: 12n }
}

function axiosRejection(status: number, data: unknown) {
  return {
    isAxiosError: true,
    name: 'AxiosError',
    code: 'ERR_BAD_RESPONSE',
    message: `Request failed with status code ${status}`,
    status,
    response: { status, statusText: '', headers: {}, data }
  }
}

describe('workspaceApi', () => {
  beforeEach(() => {
    vi.mocked(auth.getWorkspaceAuthHeader).mockResolvedValue(AUTH_HEADER)
    vi.mocked(auth.getFirebaseAuthHeader).mockResolvedValue(AUTH_HEADER)
  })

  describe('billing request dispatch telemetry', () => {
    const record = vi.fn()

    beforeEach(() => {
      const registry = new TelemetryRegistry()
      registry.registerProvider({ trackBillingEvent: record })
      setTelemetryRegistry(registry)
    })
    afterEach(() => setTelemetryRegistry(null))

    it.for(['pending_payment', 'needs_payment_method', 'subscribed'] as const)(
      'records subscription checkout response %s without calling it payment success',
      async (status) => {
        const response = { billing_op_id: 'op-subscription', status }
        mockAxiosInstance.post.mockResolvedValueOnce({ data: response })
        await expect(billingApi.subscribe('standard-monthly')).resolves.toEqual(
          response
        )
        expect(record).toHaveBeenLastCalledWith({
          operation: 'subscription_checkout',
          stage: 'checkout_received',
          outcome: 'pending',
          billing_op_id: 'op-subscription',
          checkout_status: status
        })
        expect(record).toHaveBeenCalledTimes(2)
      }
    )

    it.for(['pending', 'failed', 'completed'] as const)(
      'records top-up checkout response %s without calling it payment success',
      async (status) => {
        const response = {
          billing_op_id: 'op-topup',
          topup_id: 'op-topup',
          status,
          amount_cents: 5000
        }
        mockAxiosInstance.post.mockResolvedValueOnce({ data: response })
        await expect(billingApi.createTopup(5000)).resolves.toEqual(response)
        expect(record).toHaveBeenLastCalledWith({
          operation: 'topup',
          stage: 'checkout_received',
          outcome: 'pending',
          billing_op_id: 'op-topup',
          checkout_status: status
        })
        expect(record).toHaveBeenCalledTimes(2)
      }
    )

    it.for(['subscription_checkout', 'topup'] as const)(
      'records %s dispatch before its response, but not when authentication fails',
      async (operation) => {
        const send = () =>
          operation === 'topup'
            ? billingApi.createTopup(5000)
            : billingApi.subscribe('standard-monthly')
        const error = new Error('request rejected')
        mockAxiosInstance.post.mockImplementationOnce(() => {
          expect(record).toHaveBeenCalledExactlyOnceWith({
            operation,
            stage: 'request_sent',
            outcome: 'pending'
          })
          return Promise.reject(error)
        })
        await expect(send()).rejects.toBe(error)

        record.mockClear()
        mockAxiosInstance.post.mockClear()
        vi.mocked(auth.getWorkspaceAuthHeader).mockRejectedValueOnce(error)
        await expect(send()).rejects.toBe(error)
        expect(record).not.toHaveBeenCalled()
        expect(mockAxiosInstance.post).not.toHaveBeenCalled()
      }
    )
  })

  describe('authentication', () => {
    it('propagates error when workspace authentication rejects', async () => {
      const authError = new Error('toastMessages.userNotAuthenticated')
      vi.mocked(auth.getWorkspaceAuthHeader).mockRejectedValue(authError)

      await expect(workspaceApi.list()).rejects.toBe(authError)
    })

    it('propagates error when getFirebaseAuthHeaderOrThrow rejects', async () => {
      const authError = new Error('toastMessages.userNotAuthenticated')
      vi.mocked(auth.getFirebaseAuthHeader).mockRejectedValue(authError)

      await expect(workspaceApi.acceptInvite('token')).rejects.toBe(authError)
    })
  })

  describe('error handling', () => {
    it('wraps axios errors into WorkspaceApiError', async () => {
      const axiosErr = {
        isAxiosError: true,
        response: { headers: {}, status: 403, data: { message: 'Forbidden' } },
        message: 'Request failed'
      }
      mockAxiosInstance.get.mockRejectedValue(axiosErr)

      await expect(workspaceApi.list()).rejects.toMatchObject({
        name: 'WorkspaceApiError',
        status: 403,
        message: 'Forbidden'
      })
    })

    it.for([
      {
        operation: 'getBillingOpStatus',
        call: () => billingApi.getBillingOpStatus('op-1'),
        code: undefined
      },
      {
        operation: 'acceptInvite',
        call: () => workspaceApi.acceptInvite('token'),
        code: undefined
      },
      {
        operation: 'getCurrentWorkspace',
        call: () => workspaceApi.getCurrentWorkspace(),
        code: 'no_workspace_access'
      }
    ])(
      'names $operation as the failed operation',
      async ({ operation, call, code }) => {
        const axiosErr = {
          isAxiosError: true,
          response: {
            headers: {},
            status: 403,
            data: { message: 'Forbidden', code }
          },
          message: 'Request failed'
        }
        mockAxiosInstance.get.mockRejectedValue(axiosErr)
        mockAxiosInstance.post.mockRejectedValue(axiosErr)

        await expect(call()).rejects.toMatchObject({ operation })
      }
    )

    it.for([
      { status: 403, code: 'no_workspace_access', typed: true },
      { status: 403, code: undefined, typed: false },
      { status: 404, code: 'no_workspace_access', typed: false }
    ])(
      'a $status with code $code is NoWorkspaceAccessError: $typed',
      async ({ status, code, typed }) => {
        mockAxiosInstance.get.mockRejectedValue({
          isAxiosError: true,
          response: {
            headers: {},
            status,
            data: { message: 'No workspace', code }
          },
          message: 'Request failed'
        })

        const error = await workspaceApi.list().catch((e: unknown) => e)

        expect(error instanceof NoWorkspaceAccessError).toBe(typed)
        expect(error).toMatchObject({ status, code })
      }
    )

    it('falls back to err.message when response data has no message', async () => {
      const axiosErr = {
        isAxiosError: true,
        response: { headers: {}, status: 500, data: {} },
        message: 'Network Error'
      }
      mockAxiosInstance.get.mockRejectedValue(axiosErr)

      await expect(workspaceApi.list()).rejects.toMatchObject({
        message: 'Network Error',
        status: 500
      })
    })

    it('carries the typed error code through', async () => {
      const axiosErr = {
        isAxiosError: true,
        response: {
          headers: {},
          status: 400,
          data: { message: 'Already cancelled', code: 'ALREADY_CANCELED' }
        },
        message: 'Request failed'
      }
      mockAxiosInstance.get.mockRejectedValue(axiosErr)

      await expect(workspaceApi.list()).rejects.toMatchObject({
        code: 'ALREADY_CANCELED',
        status: 400
      })
    })

    it('drops a non-string code so callers cannot match on a surprise', async () => {
      const axiosErr = {
        isAxiosError: true,
        response: {
          headers: {},
          status: 400,
          data: { message: 'Bad', code: { a: 1 } }
        },
        message: 'Request failed'
      }
      mockAxiosInstance.get.mockRejectedValue(axiosErr)

      await expect(workspaceApi.list()).rejects.toMatchObject({
        code: undefined,
        message: 'Bad'
      })
    })

    it('rethrows non-axios errors as-is', async () => {
      const err = new TypeError('unexpected')
      mockAxiosInstance.get.mockRejectedValue(err)

      await expect(workspaceApi.list()).rejects.toBe(err)
    })
  })

  describe('workspace CRUD', () => {
    it('list() sends GET /workspaces with auth header', async () => {
      const data = { workspaces: [] }
      mockAxiosInstance.get.mockResolvedValue({ data })

      const result = await workspaceApi.list()

      expect(mockAxiosInstance.get).toHaveBeenCalledWith('/api/workspaces', {
        headers: AUTH_HEADER
      })
      expect(result).toEqual(data)
    })

    it('create() sends POST /workspaces with payload', async () => {
      const workspace = { id: '1', name: 'ws', role: 'owner' }
      mockAxiosInstance.post.mockResolvedValue({ data: workspace })

      const result = await workspaceApi.create({ name: 'ws' })

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/workspaces',
        { name: 'ws' },
        { headers: AUTH_HEADER }
      )
      expect(result).toEqual(workspace)
    })

    it('update() sends PATCH /workspaces/:id with payload', async () => {
      const workspace = { id: 'ws-1', name: 'renamed' }
      mockAxiosInstance.patch.mockResolvedValue({ data: workspace })

      const result = await workspaceApi.update('ws-1', { name: 'renamed' })

      expect(mockAxiosInstance.patch).toHaveBeenCalledWith(
        '/api/workspaces/ws-1',
        { name: 'renamed' },
        { headers: AUTH_HEADER }
      )
      expect(result).toEqual(workspace)
    })

    it('delete() sends DELETE /workspaces/:id', async () => {
      mockAxiosInstance.delete.mockResolvedValue({})

      await workspaceApi.delete('ws-1')

      expect(mockAxiosInstance.delete).toHaveBeenCalledWith(
        '/api/workspaces/ws-1',
        {
          headers: AUTH_HEADER
        }
      )
    })

    it('leave() sends POST /workspace/leave', async () => {
      mockAxiosInstance.post.mockResolvedValue({})

      await workspaceApi.leave()

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/workspace/leave',
        null,
        { headers: AUTH_HEADER }
      )
    })
  })

  describe('deployment picking', () => {
    it('listDeployments() sends GET /workspaces/:id/deployments with a 30 second timeout and no status retry', async () => {
      const data = { items: [], builds_visible: true }
      mockAxiosInstance.get.mockResolvedValue({ data })

      const result = await workspaceApi.listDeployments('ws-1', [])

      expect(mockAxiosInstance.get).toHaveBeenCalledWith(
        '/api/workspaces/ws-1/deployments',
        expect.objectContaining({
          headers: AUTH_HEADER,
          timeout: 30_000,
          __skipStatusRetry: true
        })
      )
      expect(result).toEqual(data)
    })

    it('getDeploymentCpuServer() sends GET /workspaces/:id/deployment/cpu-server and reads the step', async () => {
      const data = { deployment_id: 'dep-1', cpu_server: 'building' }
      mockAxiosInstance.get.mockResolvedValue({ data })

      const result = await workspaceApi.getDeploymentCpuServer('ws-1')

      expect(mockAxiosInstance.get).toHaveBeenCalledWith(
        '/api/workspaces/ws-1/deployment/cpu-server',
        { headers: AUTH_HEADER, timeout: 15_000 }
      )
      expect(result).toEqual(data)
    })

    it('getDeploymentCpuServer() rejects a step it does not know instead of reading it as one', async () => {
      mockAxiosInstance.get.mockResolvedValue({
        data: { cpu_server: 'exists' }
      })

      await expect(
        workspaceApi.getDeploymentCpuServer('ws-1')
      ).rejects.toThrow()
    })

    it.for([
      { status: 404, code: 'NOT_FOUND' },
      { status: 502, code: 'cpu_server_unknown' }
    ])(
      'getDeploymentCpuServer() turns a $status into a WorkspaceApiError with code $code',
      async ({ status, code }) => {
        mockAxiosInstance.get.mockRejectedValue(
          axiosRejection(status, { code, message: 'Refused' })
        )

        await expect(
          workspaceApi.getDeploymentCpuServer('ws-1')
        ).rejects.toMatchObject({
          name: 'WorkspaceApiError',
          status,
          code,
          message: 'Refused',
          operation: 'getDeploymentCpuServer'
        })
      }
    )

    it('getReleaseUnsupportedPacks() sends GET /release/unsupported-packs and reads the packs and their release', async () => {
      const data = {
        release_id: 'release-2',
        packs: [
          {
            folder: 'ComfyUI-NVIDIA-VFX',
            registry_id: 'comfyui-nvidia-vfx',
            repository: 'https://github.com/NVIDIA/ComfyUI-NVIDIA-VFX',
            cause: 'needs a GPU'
          }
        ]
      }
      mockAxiosInstance.get.mockResolvedValue({ data })

      const result = await workspaceApi.getReleaseUnsupportedPacks()

      expect(mockAxiosInstance.get).toHaveBeenCalledWith(
        '/api/release/unsupported-packs',
        { headers: AUTH_HEADER }
      )
      expect(result).toEqual(data)
    })

    it('getReleaseUnsupportedPacks() reads a pack not installed from the registry, with its cause', async () => {
      const data = {
        release_id: 'rel-picked',
        packs: [
          {
            folder: 'ComfyUI_Nvidia_RTX_Nodes',
            registry_id: '',
            repository: '',
            cause: 'needs a GPU'
          }
        ]
      }
      mockAxiosInstance.get.mockResolvedValue({ data })

      const result = await workspaceApi.getReleaseUnsupportedPacks()

      expect(result.packs).toEqual([
        {
          folder: 'ComfyUI_Nvidia_RTX_Nodes',
          registry_id: '',
          repository: '',
          cause: 'needs a GPU'
        }
      ])
    })

    it('getReleaseUnsupportedPacks() rejects a pack whose registry id is in camelCase', async () => {
      mockAxiosInstance.get.mockResolvedValue({
        data: {
          release_id: 'rel-picked',
          packs: [
            {
              folder: 'ComfyUI_Nvidia_RTX_Nodes',
              registryId: '',
              repository: '',
              cause: 'needs a GPU'
            }
          ]
        }
      })

      await expect(workspaceApi.getReleaseUnsupportedPacks()).rejects.toThrow()
    })

    it('getReleaseUnsupportedPacks() rejects a body without packs', async () => {
      mockAxiosInstance.get.mockResolvedValue({ data: { items: [] } })

      await expect(workspaceApi.getReleaseUnsupportedPacks()).rejects.toThrow()
    })

    it('pickDeployment() sends PUT /workspaces/:id/deployment with the deployment', async () => {
      mockAxiosInstance.put.mockResolvedValue({})

      await workspaceApi.pickDeployment('ws-1', { deployment_id: 'dep-1' })

      expect(mockAxiosInstance.put).toHaveBeenCalledWith(
        '/api/workspaces/ws-1/deployment',
        { deployment_id: 'dep-1' },
        { headers: AUTH_HEADER }
      )
    })

    it('startDeployment() sends POST /workspaces/:id/deployments/:deployment/start with no body and a 30 second timeout', async () => {
      const data = { deployment_id: 'dep-1/x', status: 'queued' }
      mockAxiosInstance.post.mockResolvedValue({ data })

      const result = await workspaceApi.startDeployment('ws-1', 'dep-1/x')

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/workspaces/ws-1/deployments/dep-1%2Fx/start',
        undefined,
        { headers: AUTH_HEADER, timeout: 30_000 }
      )
      expect(result).toEqual(data)
    })

    it('startDeployment() rejects an answer that does not say the status', async () => {
      mockAxiosInstance.post.mockResolvedValue({
        data: { deployment_id: 'dep-1' }
      })

      await expect(
        workspaceApi.startDeployment('ws-1', 'dep-1')
      ).rejects.toThrow()
    })

    it('startDeployment() turns a refusal into a WorkspaceApiError with its code and message', async () => {
      mockAxiosInstance.post.mockRejectedValue(
        axiosRejection(429, {
          code: 'CONCURRENCY_LIMIT',
          message: 'Three deployments are already running.'
        })
      )

      await expect(
        workspaceApi.startDeployment('ws-1', 'dep-1')
      ).rejects.toMatchObject({
        name: 'WorkspaceApiError',
        status: 429,
        code: 'CONCURRENCY_LIMIT',
        message: 'Three deployments are already running.',
        operation: 'startDeployment'
      })
    })

    it('createDeploymentModelUpload() sends POST /workspaces/:id/deployments/:deployment/model-uploads with the file', async () => {
      const data = {
        blobId: 'blob-1',
        deduplicated: false,
        parts: [
          {
            partNumber: 1,
            offsetBytes: 0,
            sizeBytes: 12,
            uploadUrl: 'https://storage.example.com/blob-1/1?sig=a',
            expiresAt: '2026-11-20T12:15:00Z'
          }
        ]
      }
      mockAxiosInstance.post.mockResolvedValue({ data })
      const payload = {
        filename: 'my_style_v2.safetensors',
        sizeBytes: 12,
        sha256: 'a'.repeat(64),
        parts: true as const
      }

      await expect(
        workspaceApi.createDeploymentModelUpload('ws-1', 'dep-1/x', payload)
      ).resolves.toEqual(data)
      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/workspaces/ws-1/deployments/dep-1%2Fx/model-uploads',
        payload,
        { headers: AUTH_HEADER }
      )
    })

    it('refreshDeploymentModelUploadParts() and completeDeploymentModelUpload() POST no body to the upload', async () => {
      const fresh = {
        partNumber: 2,
        offsetBytes: 12,
        sizeBytes: 12,
        uploadUrl: 'https://storage.example.com/blob-1/2?sig=b',
        expiresAt: '2026-11-20T12:30:00Z'
      }
      mockAxiosInstance.post.mockResolvedValueOnce({
        data: { blobId: 'blob/1', parts: [fresh] }
      })
      mockAxiosInstance.post.mockResolvedValueOnce({
        data: { blobId: 'blob/1', sizeBytes: 24 }
      })
      const controller = new AbortController()

      await expect(
        workspaceApi.refreshDeploymentModelUploadParts(
          'ws-1',
          'dep-1',
          'blob/1',
          controller.signal
        )
      ).resolves.toEqual([fresh])
      await workspaceApi.completeDeploymentModelUpload(
        'ws-1',
        'dep-1',
        'blob/1',
        controller.signal
      )

      expect(mockAxiosInstance.post).toHaveBeenNthCalledWith(
        1,
        '/api/workspaces/ws-1/deployments/dep-1/model-uploads/blob%2F1/parts',
        undefined,
        { headers: AUTH_HEADER, signal: controller.signal }
      )
      expect(mockAxiosInstance.post).toHaveBeenNthCalledWith(
        2,
        '/api/workspaces/ws-1/deployments/dep-1/model-uploads/blob%2F1/complete',
        undefined,
        { headers: AUTH_HEADER, signal: controller.signal }
      )
    })

    it('addDeploymentModel() sends POST /workspaces/:id/deployments/:deployment/models with the upload and its folder', async () => {
      mockAxiosInstance.post.mockResolvedValue({
        data: modelEntryBody('adding')
      })
      const payload = { blobId: 'blob-1', type: 'loras' }

      await expect(
        workspaceApi.addDeploymentModel('ws-1', 'dep-1', payload)
      ).resolves.toEqual(parsedModelEntry('adding'))
      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/workspaces/ws-1/deployments/dep-1/models',
        payload,
        { headers: AUTH_HEADER }
      )
    })

    it('addDeploymentModel() reads a 404 without a code as the models switch being off', async () => {
      mockAxiosInstance.post.mockRejectedValue(
        axiosRejection(404, { message: 'Not Found' })
      )

      await expect(
        workspaceApi.addDeploymentModel('ws-1', 'dep-1', {
          blobId: 'blob-1',
          type: 'loras'
        })
      ).resolves.toBe('notOn')
    })

    it.for([
      {
        body: { code: 'NOT_FOUND', message: 'Workspace not found.' },
        code: 'NOT_FOUND'
      },
      {
        body: { error: 'UPLOAD_NOT_FOUND', message: 'No such upload.' },
        code: 'UPLOAD_NOT_FOUND'
      }
    ])(
      'addDeploymentModel() refuses a 404 naming $code instead of reading it as the switch',
      async ({ body, code }) => {
        mockAxiosInstance.post.mockRejectedValue(axiosRejection(404, body))

        await expect(
          workspaceApi.addDeploymentModel('ws-1', 'dep-1', {
            blobId: 'blob-1',
            type: 'loras'
          })
        ).rejects.toMatchObject({
          name: 'WorkspaceApiError',
          status: 404,
          code,
          message: body.message,
          operation: 'addDeploymentModel'
        })
      }
    )

    it("addDeploymentModel() turns comfy-deploy's 409 into a WorkspaceApiError with its sentence", async () => {
      const message = 'Model storage for this deployment is full.'
      mockAxiosInstance.post.mockRejectedValue(
        axiosRejection(409, { error: 'MODEL_STORAGE_EXCEEDED', message })
      )

      await expect(
        workspaceApi.addDeploymentModel('ws-1', 'dep-1', {
          blobId: 'blob-1',
          type: 'loras'
        })
      ).rejects.toMatchObject({ status: 409, message })
    })

    it("addDeploymentBuildModel() sends POST /workspaces/:id/deployments/:deployment/build-models with the upload, its folder and its name, and reads the new version's id", async () => {
      mockAxiosInstance.post.mockResolvedValue({
        data: { releaseId: 'release-2' }
      })
      const payload = {
        blobId: 'blob-1',
        type: 'loras',
        filename: 'my_style_v2.safetensors'
      }

      await expect(
        workspaceApi.addDeploymentBuildModel('ws-1', 'dep-1', payload)
      ).resolves.toEqual({ releaseId: 'release-2' })
      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/workspaces/ws-1/deployments/dep-1/build-models',
        payload,
        { headers: AUTH_HEADER }
      )
    })

    it('addDeploymentBuildModel() turns a taken name into a WorkspaceApiError with its code and sentence', async () => {
      const message =
        'The build already has another loras/my_style_v2.safetensors.'
      mockAxiosInstance.post.mockRejectedValue(
        axiosRejection(409, { code: 'MODEL_NAME_TAKEN', message })
      )

      await expect(
        workspaceApi.addDeploymentBuildModel('ws-1', 'dep-1', {
          blobId: 'blob-1',
          type: 'loras',
          filename: 'my_style_v2.safetensors'
        })
      ).rejects.toMatchObject({
        name: 'WorkspaceApiError',
        status: 409,
        code: 'MODEL_NAME_TAKEN',
        message,
        operation: 'addDeploymentBuildModel'
      })
    })

    it('addDeploymentBuildModel() rejects an answer without the new version', async () => {
      mockAxiosInstance.post.mockResolvedValue({ data: {} })

      await expect(
        workspaceApi.addDeploymentBuildModel('ws-1', 'dep-1', {
          blobId: 'blob-1',
          type: 'loras',
          filename: 'my_style_v2.safetensors'
        })
      ).rejects.toMatchObject({ name: 'ZodError' })
    })

    it('listDeploymentModels() reads GET /workspaces/:id/deployments/:deployment/models', async () => {
      mockAxiosInstance.get.mockResolvedValue({
        data: { addEnabled: true, models: [modelEntryBody('ready')] }
      })
      const controller = new AbortController()

      await expect(
        workspaceApi.listDeploymentModels('ws-1', 'dep-1', controller.signal)
      ).resolves.toEqual([parsedModelEntry('ready')])
      expect(mockAxiosInstance.get).toHaveBeenCalledWith(
        '/api/workspaces/ws-1/deployments/dep-1/models',
        { headers: AUTH_HEADER, signal: controller.signal }
      )
    })

    it.for([
      {
        body: { models: [modelEntryBody('ready')] },
        reason: 'has no addEnabled'
      },
      {
        body: { addEnabled: true, models: [modelEntryBody('uploading')] },
        reason: 'has an entry with an unknown status'
      },
      {
        body: {
          addEnabled: true,
          models: [
            { id: 'model-1', filename: 'a.safetensors', status: 'ready' }
          ]
        },
        reason: 'has an entry without its size and folder'
      }
    ])(
      'listDeploymentModels() rejects a list that $reason',
      async ({ body }) => {
        mockAxiosInstance.get.mockResolvedValue({ data: body })

        await expect(
          workspaceApi.listDeploymentModels('ws-1', 'dep-1')
        ).rejects.toMatchObject({ name: 'ZodError' })
      }
    )

    it('addDeploymentModel() rejects an entry with an unknown status', async () => {
      mockAxiosInstance.post.mockResolvedValue({
        data: modelEntryBody('uploading')
      })

      await expect(
        workspaceApi.addDeploymentModel('ws-1', 'dep-1', {
          blobId: 'blob-1',
          type: 'loras'
        })
      ).rejects.toMatchObject({ name: 'ZodError' })
    })

    it('removeDeploymentModel() sends DELETE for the entry', async () => {
      mockAxiosInstance.delete.mockResolvedValue({ data: {} })

      await workspaceApi.removeDeploymentModel('ws-1', 'dep-1', 'model/1')

      expect(mockAxiosInstance.delete).toHaveBeenCalledWith(
        '/api/workspaces/ws-1/deployments/dep-1/models/model%2F1',
        { headers: AUTH_HEADER }
      )
    })

    it('does not dispatch a canceled deployment selection when authorization finishes late', async () => {
      let finishAuth!: (headers: typeof AUTH_HEADER) => void
      const pendingAuth = new Promise<typeof AUTH_HEADER>((resolve) => {
        finishAuth = resolve
      })
      vi.mocked(auth.getWorkspaceAuthHeader).mockReturnValue(pendingAuth)
      const controller = new AbortController()
      const selected = workspaceApi.pickDeployment(
        'ws-1',
        { deployment_id: 'dep-1' },
        controller.signal
      )
      controller.abort()
      finishAuth(AUTH_HEADER)
      await expect(selected).rejects.toMatchObject({ name: 'AbortError' })
      expect(mockAxiosInstance.put).not.toHaveBeenCalled()
    })

    it('does not mint a canceled top-up checkout when authorization finishes late', async () => {
      let finishAuth!: (headers: typeof AUTH_HEADER) => void
      const pendingAuth = new Promise<typeof AUTH_HEADER>((resolve) => {
        finishAuth = resolve
      })
      vi.mocked(auth.getWorkspaceAuthHeader).mockReturnValue(pendingAuth)
      const controller = new AbortController()
      const checkout = billingApi.createTopupCheckout(
        1000,
        'https://cloud.comfy.org/topup-return',
        controller.signal
      )
      controller.abort()
      finishAuth(AUTH_HEADER)
      await expect(checkout).rejects.toMatchObject({ name: 'AbortError' })
      expect(mockAxiosInstance.post).not.toHaveBeenCalled()
    })

    it('does not read a released top-up checkout when authorization finishes late', async () => {
      let finishAuth!: (headers: typeof AUTH_HEADER) => void
      const pendingAuth = new Promise<typeof AUTH_HEADER>((resolve) => {
        finishAuth = resolve
      })
      vi.mocked(auth.getWorkspaceAuthHeader).mockReturnValue(pendingAuth)
      const controller = new AbortController()
      const checkout = billingApi.getTopupCheckout('cs_1', controller.signal)
      controller.abort()
      finishAuth(AUTH_HEADER)
      await expect(checkout).rejects.toMatchObject({ name: 'AbortError' })
      expect(mockAxiosInstance.get).not.toHaveBeenCalled()
    })

    it('forwards top-up checkout read cancellation to the transport', async () => {
      mockAxiosInstance.get.mockResolvedValue({ data: {} })
      const controller = new AbortController()
      await billingApi.getTopupCheckout('cs_1', controller.signal)
      expect(mockAxiosInstance.get).toHaveBeenCalledWith(
        '/api/billing/topup/checkouts/cs_1',
        { headers: AUTH_HEADER, timeout: 10_000, signal: controller.signal }
      )
    })

    it('forwards deployment selection cancellation to the transport', async () => {
      mockAxiosInstance.put.mockResolvedValue({})
      const controller = new AbortController()
      await workspaceApi.pickDeployment(
        'ws-1',
        { deployment_id: 'dep-1' },
        controller.signal
      )
      expect(mockAxiosInstance.put).toHaveBeenCalledWith(
        '/api/workspaces/ws-1/deployment',
        { deployment_id: 'dep-1' },
        { headers: AUTH_HEADER, signal: controller.signal }
      )
    })

    it('clearDeployment() sends DELETE /workspaces/:id/deployment, with follow=workspace only when asked', async () => {
      mockAxiosInstance.delete.mockResolvedValue({})

      await workspaceApi.clearDeployment('ws-1')
      await workspaceApi.clearDeployment('ws-1', { follow: 'workspace' })

      expect(mockAxiosInstance.delete).toHaveBeenNthCalledWith(
        1,
        '/api/workspaces/ws-1/deployment',
        { headers: AUTH_HEADER, params: undefined }
      )
      expect(mockAxiosInstance.delete).toHaveBeenNthCalledWith(
        2,
        '/api/workspaces/ws-1/deployment',
        { headers: AUTH_HEADER, params: { follow: 'workspace' } }
      )
    })

    it('forwards a clear cancellation to the transport', async () => {
      mockAxiosInstance.delete.mockResolvedValue({})
      const controller = new AbortController()
      await workspaceApi.clearDeployment('ws-1', { signal: controller.signal })
      expect(mockAxiosInstance.delete).toHaveBeenCalledWith(
        '/api/workspaces/ws-1/deployment',
        { headers: AUTH_HEADER, params: undefined, signal: controller.signal }
      )
    })

    it('does not send a canceled clear when authorization finishes late', async () => {
      let finishAuth!: (headers: typeof AUTH_HEADER) => void
      const pendingAuth = new Promise<typeof AUTH_HEADER>((resolve) => {
        finishAuth = resolve
      })
      vi.mocked(auth.getWorkspaceAuthHeader).mockReturnValue(pendingAuth)
      const controller = new AbortController()
      const cleared = workspaceApi.clearDeployment('ws-1', {
        signal: controller.signal
      })
      controller.abort()
      finishAuth(AUTH_HEADER)
      await expect(cleared).rejects.toMatchObject({ name: 'AbortError' })
      expect(mockAxiosInstance.delete).not.toHaveBeenCalled()
    })

    it('setDefaultDeployment() sends PUT /workspaces/:id/default-deployment with the deployment', async () => {
      mockAxiosInstance.put.mockResolvedValue({})

      await workspaceApi.setDefaultDeployment('ws-1', {
        deployment_id: 'dep-1'
      })

      expect(mockAxiosInstance.put).toHaveBeenCalledWith(
        '/api/workspaces/ws-1/default-deployment',
        { deployment_id: 'dep-1' },
        { headers: AUTH_HEADER }
      )
    })

    it('clearDefaultDeployment() sends DELETE /workspaces/:id/default-deployment', async () => {
      mockAxiosInstance.delete.mockResolvedValue({})

      await workspaceApi.clearDefaultDeployment('ws-1')

      expect(mockAxiosInstance.delete).toHaveBeenCalledWith(
        '/api/workspaces/ws-1/default-deployment',
        { headers: AUTH_HEADER }
      )
    })

    it('checkDeploymentCompatibility() sends POST /workspaces/:id/deployments/compatibility with the node types', async () => {
      const data = {
        deployments: [
          { deployment_id: 'dep-1', missing_node_types: [], unknown: false }
        ],
        cloud: { missing_node_types: ['Power Lora Loader (rgthree)'] }
      }
      mockAxiosInstance.post.mockResolvedValue({ data })

      const result = await workspaceApi.checkDeploymentCompatibility('ws-1', [
        'KSampler',
        'Power Lora Loader (rgthree)'
      ])

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/workspaces/ws-1/deployments/compatibility',
        { node_types: ['KSampler', 'Power Lora Loader (rgthree)'] },
        { headers: AUTH_HEADER }
      )
      expect(result).toEqual(data)
    })

    it.for([
      {
        answer: 'a Comfy Cloud answer with no missing list',
        data: {
          deployments: [
            { deployment_id: 'dep-1', missing_node_types: [], unknown: false }
          ],
          cloud: {}
        }
      },
      {
        answer: 'a deployment answer with no unknown flag',
        data: {
          deployments: [{ deployment_id: 'dep-1', missing_node_types: [] }],
          cloud: { missing_node_types: [] }
        }
      }
    ])(
      'checkDeploymentCompatibility() rejects $answer instead of reading it as runs',
      async ({ data }) => {
        mockAxiosInstance.post.mockResolvedValue({ data })

        await expect(
          workspaceApi.checkDeploymentCompatibility('ws-1', ['KSampler'])
        ).rejects.toMatchObject({ name: 'ZodError' })
      }
    )
  })

  describe('member management', () => {
    it('listMembers() sends GET with params', async () => {
      const data = {
        members: [],
        pagination: { offset: 0, limit: 10, total: 0 }
      }
      mockAxiosInstance.get.mockResolvedValue({ data })

      const result = await workspaceApi.listMembers({
        offset: 0,
        limit: 10
      })

      expect(mockAxiosInstance.get).toHaveBeenCalledWith(
        '/api/workspace/members',
        {
          headers: AUTH_HEADER,
          params: { offset: 0, limit: 10 }
        }
      )
      expect(result).toEqual(data)
    })

    it('removeMember() sends DELETE /workspace/members/:userId', async () => {
      mockAxiosInstance.delete.mockResolvedValue({})

      await workspaceApi.removeMember('user-42')

      expect(mockAxiosInstance.delete).toHaveBeenCalledWith(
        '/api/workspace/members/user-42',
        { headers: AUTH_HEADER }
      )
    })

    it('updateMemberRole() sends PATCH /workspace/members/:userId with the role', async () => {
      const updated = {
        id: 'user-42',
        name: 'Jane',
        email: 'jane@test.comfy.org',
        joined_at: '2025-01-03T00:00:00Z',
        role: 'owner',
        is_original_owner: false
      }
      mockAxiosInstance.patch.mockResolvedValue({ data: updated })

      const result = await workspaceApi.updateMemberRole('user-42', 'owner')

      expect(mockAxiosInstance.patch).toHaveBeenCalledWith(
        '/api/workspace/members/user-42',
        { role: 'owner' },
        { headers: AUTH_HEADER }
      )
      expect(result).toEqual(updated)
    })
  })

  describe('invite management', () => {
    it('listInvites() sends GET /workspace/invites', async () => {
      const data = { invites: [] }
      mockAxiosInstance.get.mockResolvedValue({ data })

      const result = await workspaceApi.listInvites()

      expect(mockAxiosInstance.get).toHaveBeenCalledWith(
        '/api/workspace/invites',
        {
          headers: AUTH_HEADER
        }
      )
      expect(result).toEqual(data)
    })

    it('createInvite() sends POST /workspace/invites', async () => {
      const invite = { id: 'inv-1', email: 'a@b.com' }
      mockAxiosInstance.post.mockResolvedValue({ data: invite })

      const result = await workspaceApi.createInvite({ email: 'a@b.com' })

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/workspace/invites',
        { email: 'a@b.com' },
        { headers: AUTH_HEADER }
      )
      expect(result).toEqual(invite)
    })

    it('revokeInvite() sends DELETE /workspace/invites/:id', async () => {
      mockAxiosInstance.delete.mockResolvedValue({})

      await workspaceApi.revokeInvite('inv-1')

      expect(mockAxiosInstance.delete).toHaveBeenCalledWith(
        '/api/workspace/invites/inv-1',
        { headers: AUTH_HEADER }
      )
    })

    it('resendInvite() sends POST /workspace/invites/:id/resend', async () => {
      const invite = {
        id: 'inv-1',
        email: 'a@b.com',
        invited_at: '2024-02-01T00:00:00Z',
        expires_at: '2024-02-08T00:00:00Z'
      }
      mockAxiosInstance.post.mockResolvedValue({ data: invite })

      const result = await workspaceApi.resendInvite('inv-1')

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/workspace/invites/inv-1/resend',
        null,
        { headers: AUTH_HEADER }
      )
      expect(result).toEqual(invite)
    })

    it('acceptInvite() uses firebase auth and POST /invites/:token/accept', async () => {
      const data = { workspace_id: 'ws-1', workspace_name: 'Team' }
      mockAxiosInstance.post.mockResolvedValue({ data })

      const result = await workspaceApi.acceptInvite('abc-token')

      expect(auth.getFirebaseAuthHeader).toHaveBeenCalled()
      expect(auth.getWorkspaceAuthHeader).not.toHaveBeenCalled()
      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/invites/abc-token/accept',
        null,
        { headers: AUTH_HEADER, __skipUnifiedRemint: true }
      )
      expect(result).toEqual(data)
    })
  })

  describe('billing', () => {
    it('getBillingStatus() sends GET /billing/status and returns the body unchanged', async () => {
      const data = { is_active: true, has_funds: true }
      mockAxiosInstance.get.mockResolvedValue({ data })

      const result = await billingApi.getBillingStatus()

      expect(mockAxiosInstance.get).toHaveBeenCalledWith(
        '/api/billing/status',
        {
          headers: AUTH_HEADER
        }
      )
      expect(result).toEqual(data)
    })

    it('getBillingBalance() sends GET /billing/balance', async () => {
      const data = { amount_micros: 5000000, currency: 'USD' }
      mockAxiosInstance.get.mockResolvedValue({ data })

      const result = await billingApi.getBillingBalance()

      expect(mockAxiosInstance.get).toHaveBeenCalledWith(
        '/api/billing/balance',
        {
          headers: AUTH_HEADER
        }
      )
      expect(result).toEqual(data)
    })

    it('getBillingCapabilities() sends GET /billing/capabilities', async () => {
      const controller = new AbortController()
      const data = {
        resolved_for: { user_id: 'user-1', workspace_id: 'workspace-1' },
        capabilities: {
          can_subscribe_self_serve: true,
          can_top_up: false,
          can_cancel: true,
          can_reactivate: true,
          can_change_seats: true,
          can_invite_members: true,
          can_manage_members: true,
          can_delete_workspace: false,
          can_leave_workspace: false,
          can_manage_billing: false,
          can_manage_partner_node_access: false,
          can_view_pending_invites: false,
          can_view_team_usage: false,
          can_view_workspace_usage: false,
          can_view_unallocated_usage: false,
          can_downgrade_to_personal: false
        }
      }
      mockAxiosInstance.get.mockResolvedValue({ data })

      const result = await billingApi.getBillingCapabilities(controller.signal)

      expect(mockAxiosInstance.get).toHaveBeenCalledWith(
        '/api/billing/capabilities',
        { headers: AUTH_HEADER, timeout: 10_000, signal: controller.signal }
      )
      expect(result).toEqual(data)
    })

    it('getBillingAutoReload() sends GET /billing/auto-reload with a 10 second timeout', async () => {
      const data = { status: 'off' }
      mockAxiosInstance.get.mockResolvedValue({ data })

      const result = await billingApi.getBillingAutoReload()

      expect(mockAxiosInstance.get).toHaveBeenCalledWith(
        '/api/billing/auto-reload',
        { headers: AUTH_HEADER, timeout: 10_000 }
      )
      expect(result).toEqual(data)
    })

    it('getBillingPlans() sends GET /billing/plans', async () => {
      const data = { plans: [] }
      mockAxiosInstance.get.mockResolvedValue({ data })

      const result = await billingApi.getBillingPlans()

      expect(mockAxiosInstance.get).toHaveBeenCalledWith('/api/billing/plans', {
        headers: AUTH_HEADER
      })
      expect(result).toEqual(data)
    })

    const retentionFlow = {
      session_id: '00000000-0000-4000-8000-000000000001',
      expires_at: 2_000_000_000,
      subscription: {
        currency: 'usd',
        unit_amount: 2000,
        quantity: 1,
        period_end: 2_000_000_000
      }
    }

    it.for([
      { name: 'without an offer', data: retentionFlow },
      {
        name: 'with an offer',
        data: {
          ...retentionFlow,
          experiment_variant: 'save_30_next_3_v1',
          offer: {
            id: 'save_30_next_3_v1',
            percent_off: 30,
            duration_in_months: 3
          }
        }
      }
    ])('prepareRetentionFlow() returns a session $name', async ({ data }) => {
      mockAxiosInstance.post.mockResolvedValue({ data })

      await expect(billingApi.prepareRetentionFlow()).resolves.toEqual(data)
      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/billing/retention/prepare',
        {},
        { headers: AUTH_HEADER, timeout: 5_000 }
      )
    })

    it('prepareRetentionFlow() rejects a malformed session', async () => {
      mockAxiosInstance.post.mockResolvedValue({
        data: { ...retentionFlow, session_id: 'not-a-session' }
      })

      await expect(billingApi.prepareRetentionFlow()).rejects.toMatchObject({
        name: 'ZodError'
      })
    })

    it('acceptRetentionOffer() sends only the session', async () => {
      const data = { billing_op_id: 'op-1', status: 'pending' }
      mockAxiosInstance.post.mockResolvedValue({ data })

      await expect(
        billingApi.acceptRetentionOffer(retentionFlow.session_id)
      ).resolves.toEqual(data)
      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/billing/retention/accept',
        { session_id: retentionFlow.session_id },
        { headers: AUTH_HEADER }
      )
    })

    it('recordRetentionFlowEvent() posts the event', async () => {
      mockAxiosInstance.post.mockResolvedValue({ data: undefined })
      const event = {
        session_id: retentionFlow.session_id,
        event: 'offer_shown'
      } as const

      await billingApi.recordRetentionFlowEvent(event)

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/billing/retention/events',
        event,
        { headers: AUTH_HEADER }
      )
    })

    it('prepareRetentionFlow() normalizes Axios failures', async () => {
      mockAxiosInstance.post.mockRejectedValue({
        isAxiosError: true,
        response: {
          headers: {},
          status: 503,
          data: {
            message: 'cancellation offers are unavailable',
            code: 'RETENTION_UNAVAILABLE'
          }
        },
        message: 'Request failed',
        config: { headers: AUTH_HEADER }
      })

      await expect(billingApi.prepareRetentionFlow()).rejects.toMatchObject({
        name: 'WorkspaceApiError',
        status: 503,
        code: 'RETENTION_UNAVAILABLE',
        message: 'cancellation offers are unavailable'
      })
    })
  })

  describe('subscription', () => {
    it('listSavedPaymentMethods() returns masked methods from GET', async () => {
      const data: SavedPaymentMethod[] = [
        {
          type: 'card',
          id: 'pm_saved',
          brand: 'visa',
          last4: '4242',
          is_default: true
        }
      ]
      mockAxiosInstance.get.mockResolvedValue({ data })

      const result = await billingApi.listSavedPaymentMethods()

      expect(mockAxiosInstance.get).toHaveBeenCalledWith(
        '/api/billing/payment-methods',
        { headers: AUTH_HEADER }
      )
      expect(result).toEqual(data)
    })

    it('previewSubscribe() sends the promotion code only when applied', async () => {
      mockAxiosInstance.post.mockResolvedValue({ data: { allowed: true } })

      await billingApi.previewSubscribe('pro-monthly', {
        promotionCode: 'SAVE20'
      })

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/billing/preview-subscribe',
        expect.objectContaining({ promotion_code: 'SAVE20' }),
        { headers: AUTH_HEADER }
      )
    })

    it('subscribe() echoes the quote and selected saved method', async () => {
      mockAxiosInstance.post.mockResolvedValue({
        data: { billing_op_id: 'op-quote', status: 'subscribed' }
      })

      await billingApi.subscribe('pro-monthly', {
        promotionCode: 'SAVE20',
        quoteId: 'quote_123',
        quoteVersion: 2,
        savedPaymentMethodId: 'pm_saved'
      })

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/billing/subscribe',
        expect.objectContaining({
          promotion_code: 'SAVE20',
          quote_id: 'quote_123',
          quote_version: 2,
          saved_payment_method_id: 'pm_saved'
        }),
        { headers: AUTH_HEADER }
      )
    })

    it('subscribe() omits a promotion code when none is applied', async () => {
      mockAxiosInstance.post.mockResolvedValue({
        data: { billing_op_id: 'op-no-promo', status: 'subscribed' }
      })

      await billingApi.subscribe('pro-monthly')

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/billing/subscribe',
        expect.objectContaining({ promotion_code: undefined }),
        { headers: AUTH_HEADER }
      )
    })

    it('previewSubscribe() sends fields defined by the ingest contract', async () => {
      const data = { allowed: true, transition_type: 'new_subscription' }
      mockAxiosInstance.post.mockResolvedValue({ data })

      const result = await billingApi.previewSubscribe(
        'team_per_credit_annual',
        {
          teamCreditStopId: 'team_700'
        }
      )

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/billing/preview-subscribe',
        {
          plan_slug: 'team_per_credit_annual',
          team_credit_stop_id: 'team_700'
        },
        { headers: AUTH_HEADER }
      )
      expect(result).toEqual(data)
    })

    it('subscribe() sends POST with plan_slug and optional URLs', async () => {
      const data = { billing_op_id: 'op-1', status: 'subscribed' }
      mockAxiosInstance.post.mockResolvedValue({ data })

      const result = await billingApi.subscribe('pro-monthly', {
        confirmationToken: 'ctoken_1',
        returnUrl: 'https://return.url',
        cancelUrl: 'https://cancel.url'
      })

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/billing/subscribe',
        {
          plan_slug: 'pro-monthly',
          confirmation_token: 'ctoken_1',
          return_url: 'https://return.url',
          cancel_url: 'https://cancel.url',
          team_credit_stop_id: undefined,
          billing_cycle: undefined
        },
        { headers: AUTH_HEADER }
      )
      expect(result).toEqual(data)
    })

    it('subscribe() sends team_credit_stop_id and billing_cycle for team plans', async () => {
      const data = { billing_op_id: 'op-1b', status: 'needs_payment_method' }
      mockAxiosInstance.post.mockResolvedValue({ data })

      const result = await billingApi.subscribe('team_per_credit_annual', {
        teamCreditStopId: 'team_700',
        billingCycle: 'yearly'
      })

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/billing/subscribe',
        {
          plan_slug: 'team_per_credit_annual',
          confirmation_token: undefined,
          return_url: undefined,
          cancel_url: undefined,
          team_credit_stop_id: 'team_700',
          billing_cycle: 'yearly'
        },
        { headers: AUTH_HEADER }
      )
      expect(result).toEqual(data)
    })

    it('subscribe() sends confirm_reactivation when reactivating a cancelled subscription', async () => {
      const data = { billing_op_id: 'op-1c', status: 'subscribed' }
      mockAxiosInstance.post.mockResolvedValue({ data })

      const result = await billingApi.subscribe('pro-monthly', {
        confirmReactivation: true,
        prorationAt: '2026-07-29T12:00:00Z'
      })

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/billing/subscribe',
        expect.objectContaining({
          plan_slug: 'pro-monthly',
          confirm_reactivation: true,
          proration_at: '2026-07-29T12:00:00Z'
        }),
        { headers: AUTH_HEADER }
      )
      expect(result).toEqual(data)
    })

    it('cancelSubscription() sends POST with idempotency_key', async () => {
      const data = { billing_op_id: 'op-2', cancel_at: '2026-05-01' }
      mockAxiosInstance.post.mockResolvedValue({ data })

      const result = await billingApi.cancelSubscription('key-1')

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/billing/subscription/cancel',
        { idempotency_key: 'key-1' },
        { headers: AUTH_HEADER }
      )
      expect(result).toEqual(data)
    })

    it('resubscribe() sends POST /billing/subscription/resubscribe', async () => {
      const data = { billing_op_id: 'op-3', status: 'active' }
      mockAxiosInstance.post.mockResolvedValue({ data })

      const result = await billingApi.resubscribe('key-2')

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/billing/subscription/resubscribe',
        { idempotency_key: 'key-2' },
        { headers: AUTH_HEADER }
      )
      expect(result).toEqual(data)
    })
  })

  describe('payment', () => {
    it('getPaymentPortalUrl() sends POST with return_url', async () => {
      const data = { url: 'https://stripe.com/portal' }
      mockAxiosInstance.post.mockResolvedValue({ data })

      const result = await billingApi.getPaymentPortalUrl(
        'https://app.com/settings'
      )

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/billing/payment-portal',
        { return_url: 'https://app.com/settings' },
        { headers: AUTH_HEADER, timeout: 30_000 }
      )
      expect(result).toEqual(data)
    })

    it('getPaymentPortalUrl() asks for the payment-method update flow when named', async () => {
      mockAxiosInstance.post.mockResolvedValue({
        data: { url: 'https://stripe.com/portal' }
      })

      await billingApi.getPaymentPortalUrl(
        'https://app.com/settings',
        'payment_method_update'
      )

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/billing/payment-portal',
        {
          return_url: 'https://app.com/settings',
          flow_type: 'payment_method_update'
        },
        { headers: AUTH_HEADER, timeout: 30_000 }
      )
    })

    it('preserves an above-limit refusal from the legacy top-up transport', async () => {
      mockAxiosInstance.post.mockRejectedValue(
        axiosRejection(400, {
          code: 'INVALID_AMOUNT',
          message: "Amount is above this workspace's top-up limit.",
          details: { reason: 'above_max' }
        })
      )

      await expect(billingApi.createTopup(500_100)).rejects.toMatchObject({
        name: 'WorkspaceApiError',
        status: 400,
        code: 'INVALID_AMOUNT',
        details: { reason: 'above_max' }
      })
    })

    it('createTopup() sends POST with amount_cents and idempotency_key', async () => {
      const data = {
        billing_op_id: 'op-4',
        topup_id: 'top-1',
        status: 'pending',
        amount_cents: 1000
      }
      mockAxiosInstance.post.mockResolvedValue({ data })

      const result = await billingApi.createTopup(1000, 'key-3')

      expect(mockAxiosInstance.post).toHaveBeenCalledWith(
        '/api/billing/topup',
        { amount_cents: 1000, idempotency_key: 'key-3' },
        { headers: AUTH_HEADER }
      )
      expect(result).toEqual(data)
    })
  })

  describe('billing events', () => {
    it('getBillingEvents() sends GET with params', async () => {
      const data = { total: 0, events: [], page: 1, limit: 10, totalPages: 0 }
      mockAxiosInstance.get.mockResolvedValue({ data })

      const result = await billingApi.getBillingEvents({
        page: 1,
        limit: 10
      })

      expect(mockAxiosInstance.get).toHaveBeenCalledWith(
        '/api/billing/events',
        {
          headers: AUTH_HEADER,
          params: { page: 1, limit: 10 }
        }
      )
      expect(result).toEqual(data)
    })

    it('getBillingOpStatus() sends GET /billing/ops/:id', async () => {
      const data = {
        id: 'op-1',
        status: 'pending',
        authentication_state: 'failed_retryable',
        decline_reason: 'card_declined',
        payment_intent_client_secret: 'pi_secret_current',
        started_at: '2026-01-01T00:00:00Z'
      } satisfies BillingOpStatusResponse
      mockAxiosInstance.get.mockResolvedValue({ data })

      const result = await billingApi.getBillingOpStatus('op-1')

      expect(mockAxiosInstance.get).toHaveBeenCalledWith(
        '/api/billing/ops/op-1',
        {
          headers: AUTH_HEADER,
          timeout: 30_000
        }
      )
      expect(result).toEqual(data)
    })
  })
})
