import axios from 'axios'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { useReleaseService } from '@/platform/updates/common/releaseService'

// Hoist the mock to avoid hoisting issues
const mockAxiosInstance = vi.hoisted(() => ({
  get: vi.fn(),
}))

vi.mock<unknown>(import('axios'), () => ({
  default: {
    create: vi.fn(() => mockAxiosInstance),
    isAxiosError: vi.fn(),
  },
}))

describe('useReleaseService', () => {
  let service: ReturnType<typeof useReleaseService>

  const mockReleases = [
    {
      id: 1,
      project: 'comfyui' as const,
      version: '1.2.0',
      attention: 'high' as const,
      content: 'New features and improvements',
      published_at: '2023-12-01T00:00:00Z',
    },
  ]

  beforeEach(() => {
    useRemoteConfigStore().acceptConfig(
      { comfy_api_base_url: 'https://api.example.com' },
      false,
    )
    vi.mocked(axios.isAxiosError).mockReturnValue(true)
    service = useReleaseService()
  })

  it('should initialize with default state', () => {
    expect(service.isLoading.value).toBe(false)
    expect(service.error.value).toBeNull()
  })

  describe('getReleases', () => {
    it('should fetch releases successfully', async () => {
      mockAxiosInstance.get.mockResolvedValue({ data: mockReleases })

      const result = await service.getReleases({
        project: 'comfyui',
        current_version: '1.0.0',
      })

      expect(mockAxiosInstance.get).toHaveBeenCalledWith('/releases', {
        baseURL: 'https://api.example.com',
        params: {
          project: 'comfyui',
          current_version: '1.0.0',
        },
        signal: undefined,
        headers: undefined,
      })

      expect(result).toEqual(mockReleases)
      expect(service.isLoading.value).toBe(false)
      expect(service.error.value).toBeNull()
    })

    it('should fetch releases with form_factor parameter', async () => {
      mockAxiosInstance.get.mockResolvedValue({ data: mockReleases })

      const result = await service.getReleases({
        project: 'comfyui',
        current_version: '1.0.0',
        form_factor: 'desktop-windows',
      })

      expect(mockAxiosInstance.get).toHaveBeenCalledWith('/releases', {
        baseURL: 'https://api.example.com',
        params: {
          project: 'comfyui',
          current_version: '1.0.0',
          form_factor: 'desktop-windows',
        },
        signal: undefined,
        headers: undefined,
      })

      expect(result).toEqual(mockReleases)
    })

    it('sends the request to the base URL configured after service creation', async () => {
      useRemoteConfigStore().acceptConfig(
        { comfy_api_base_url: 'https://changed.example.com' },
        false,
      )
      mockAxiosInstance.get.mockResolvedValue({ data: mockReleases })

      await service.getReleases({ project: 'comfyui' })

      expect(mockAxiosInstance.get).toHaveBeenCalledWith('/releases', {
        baseURL: 'https://changed.example.com',
        params: { project: 'comfyui' },
        signal: undefined,
        headers: undefined,
      })
    })

    it('should pass abort signal when provided', async () => {
      const abortController = new AbortController()
      mockAxiosInstance.get.mockResolvedValue({ data: mockReleases })

      await service.getReleases(
        { project: 'comfyui' },
        { signal: abortController.signal },
      )

      expect(mockAxiosInstance.get).toHaveBeenCalledWith('/releases', {
        baseURL: 'https://api.example.com',
        params: { project: 'comfyui' },
        signal: abortController.signal,
        headers: undefined,
      })
    })

    it('should send Comfy-Env header when deployEnvironment is provided', async () => {
      mockAxiosInstance.get.mockResolvedValue({ data: mockReleases })

      await service.getReleases(
        { project: 'comfyui' },
        { deployEnvironment: 'local-desktop' },
      )

      expect(mockAxiosInstance.get).toHaveBeenCalledWith('/releases', {
        baseURL: 'https://api.example.com',
        params: { project: 'comfyui' },
        signal: undefined,
        headers: { 'Comfy-Env': 'local-desktop' },
      })
    })

    it('should send the auth header alongside Comfy-Env when provided', async () => {
      mockAxiosInstance.get.mockResolvedValue({ data: mockReleases })

      await service.getReleases(
        { project: 'cloud' },
        {
          deployEnvironment: 'cloud',
          authHeader: { Authorization: 'Bearer token' },
        },
      )

      expect(mockAxiosInstance.get).toHaveBeenCalledWith('/releases', {
        baseURL: 'https://api.example.com',
        params: { project: 'cloud' },
        signal: undefined,
        headers: { 'Comfy-Env': 'cloud', Authorization: 'Bearer token' },
      })
    })

    it('should send no headers when the auth header is null', async () => {
      mockAxiosInstance.get.mockResolvedValue({ data: mockReleases })

      await service.getReleases({ project: 'cloud' }, { authHeader: null })

      expect(mockAxiosInstance.get).toHaveBeenCalledWith('/releases', {
        baseURL: 'https://api.example.com',
        params: { project: 'cloud' },
        signal: undefined,
        headers: undefined,
      })
    })

    it('should handle API errors with response', async () => {
      const errorResponse = {
        response: {
          status: 400,
          data: { message: 'Invalid parameters' },
        },
      }
      mockAxiosInstance.get.mockRejectedValue(errorResponse)
      vi.mocked(axios.isAxiosError).mockReturnValue(true)

      const result = await service.getReleases({ project: 'comfyui' })

      expect(result).toBeNull()
      expect(service.error.value).toBe('Invalid project or version parameter')
      expect(service.isLoading.value).toBe(false)
    })

    it('should handle 401 errors', async () => {
      const errorResponse = {
        response: {
          status: 401,
          data: { message: 'Unauthorized' },
        },
      }
      mockAxiosInstance.get.mockRejectedValue(errorResponse)

      const result = await service.getReleases({ project: 'comfyui' })

      expect(result).toBeNull()
      expect(service.error.value).toBe('Unauthorized: Authentication required')
    })

    it('should handle 404 errors', async () => {
      const errorResponse = {
        response: {
          status: 404,
          data: { message: 'Not found' },
        },
      }
      mockAxiosInstance.get.mockRejectedValue(errorResponse)

      const result = await service.getReleases({ project: 'comfyui' })

      expect(result).toBeNull()
      expect(service.error.value).toBe('Not found: Not found')
    })

    it('should handle 500 errors', async () => {
      const errorResponse = {
        response: {
          status: 500,
          data: { message: 'Server error' },
        },
      }
      mockAxiosInstance.get.mockRejectedValue(errorResponse)

      const result = await service.getReleases({ project: 'comfyui' })

      expect(result).toBeNull()
      expect(service.error.value).toBe('Server error: Server error')
    })

    it('should handle network errors', async () => {
      const networkError = new Error('Network Error')
      mockAxiosInstance.get.mockRejectedValue(networkError)

      const result = await service.getReleases({ project: 'comfyui' })

      expect(result).toBeNull()
      expect(service.error.value).toBe('Failed to get releases: Network Error')
    })

    it('should handle abort errors gracefully', async () => {
      const abortError = {
        name: 'AbortError',
        message: 'Request aborted',
      }
      mockAxiosInstance.get.mockRejectedValue(abortError)

      const result = await service.getReleases({ project: 'comfyui' })

      expect(result).toBeNull()
      expect(service.error.value).toContain('Request aborted') // Abort errors are handled
    })

    it('should handle non-Error objects', async () => {
      const stringError = 'String error'
      mockAxiosInstance.get.mockRejectedValue(stringError)

      const result = await service.getReleases({ project: 'comfyui' })

      expect(result).toBeNull()
      expect(service.error.value).toBe('Failed to get releases: undefined')
    })

    it('should set loading state correctly', async () => {
      let resolvePromise: (value: unknown) => void
      const promise = new Promise((resolve) => {
        resolvePromise = resolve
      })
      mockAxiosInstance.get.mockReturnValue(promise)

      const fetchPromise = service.getReleases({ project: 'comfyui' })
      expect(service.isLoading.value).toBe(true)

      resolvePromise!({ data: mockReleases })
      await fetchPromise

      expect(service.isLoading.value).toBe(false)
    })

    it('should reset error state on new request', async () => {
      // First request fails
      mockAxiosInstance.get.mockRejectedValueOnce(new Error('First error'))
      await service.getReleases({ project: 'comfyui' })
      expect(service.error.value).toBe('Failed to get releases: First error')

      // Second request succeeds
      mockAxiosInstance.get.mockResolvedValueOnce({ data: mockReleases })
      await service.getReleases({ project: 'comfyui' })
      expect(service.error.value).toBeNull()
    })
  })
})
