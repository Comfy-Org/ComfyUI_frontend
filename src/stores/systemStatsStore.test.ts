import { beforeEach, describe, expect, it, vi } from 'vitest'

import type { SystemStats } from '@comfyorg/api-client/types'
import { api } from '@/scripts/api'
import { useSystemStatsStore } from '@/stores/systemStatsStore'

const mockData = vi.hoisted(() => ({ isDesktop: false }))

vi.mock(import('@/scripts/api'))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isDesktop() {
    return mockData.isDesktop
  },
  isCloud: false
}))

describe('useSystemStatsStore', () => {
  let store: ReturnType<typeof useSystemStatsStore>

  const reportError = vi.fn()

  beforeEach(() => {
    vi.stubGlobal('reportError', reportError)
    // Mock API to prevent automatic fetch on store creation
    vi.mocked(api.getSystemStats).mockResolvedValue(null!)
    store = useSystemStatsStore()
  })

  it('should initialize and start fetching immediately', async () => {
    // useAsyncState with immediate: true starts loading right away
    // In test environment, the mock resolves immediately so loading might be false already
    expect(store.systemStats).toBeNull() // Initial value is null
    expect(store.error).toBeUndefined()

    // Wait for initial fetch to complete
    await new Promise((resolve) => setTimeout(resolve, 0))
    expect(store.isInitialized).toBe(true) // Should be initialized after fetch
  })

  describe('refetchSystemStats', () => {
    it('should fetch system stats successfully', async () => {
      const mockStats = {
        system: {
          os: 'Windows',
          python_version: '3.10.0',
          embedded_python: false,
          comfyui_version: '1.0.0',
          pytorch_version: '2.0.0',
          required_frontend_version: '1.24.0',
          argv: [],
          ram_total: 16000000000,
          ram_free: 8000000000
        },
        devices: []
      }

      vi.mocked(api.getSystemStats).mockResolvedValue(mockStats)

      await store.refetchSystemStats()

      expect(store.systemStats).toEqual(mockStats)
      expect(store.isLoading).toBe(false)
      expect(store.error).toBeUndefined() // useAsyncState uses undefined for no error
      expect(store.isInitialized).toBe(true)
      expect(api.getSystemStats).toHaveBeenCalled()
    })

    it('should handle API errors', async () => {
      const error = new Error('API Error')
      vi.mocked(api.getSystemStats).mockRejectedValue(error)

      await store.refetchSystemStats()

      expect(store.systemStats).toBeNull() // Initial value stays null on error
      expect(store.isLoading).toBe(false)
      expect(store.error).toEqual(error) // useAsyncState stores the actual error object
    })

    it('should not report a fetch timeout as an unhandled error', async () => {
      vi.mocked(api.getSystemStats).mockRejectedValue(
        new DOMException('Fetch timeout', 'TimeoutError')
      )

      await store.refetchSystemStats()

      expect(store.error).toBeInstanceOf(DOMException)
      expect(reportError).not.toHaveBeenCalled()
    })

    it('should still report a non-timeout failure', async () => {
      const error = new SyntaxError('Unexpected token < in JSON')
      vi.mocked(api.getSystemStats).mockRejectedValue(error)

      await store.refetchSystemStats()

      expect(reportError).toHaveBeenCalledWith(error)
    })

    it('should handle non-Error objects', async () => {
      vi.mocked(api.getSystemStats).mockRejectedValue('String error')

      await store.refetchSystemStats()

      expect(store.error).toBe('String error') // useAsyncState stores the actual error
    })

    it('should set loading state correctly', async () => {
      let resolvePromise: (value: SystemStats) => void = () => {}
      const promise = new Promise<SystemStats>((resolve) => {
        resolvePromise = resolve
      })
      vi.mocked(api.getSystemStats).mockReturnValue(promise)

      const fetchPromise = store.refetchSystemStats()
      expect(store.isLoading).toBe(true)

      resolvePromise({} as SystemStats)
      await fetchPromise

      expect(store.isLoading).toBe(false)
    })

    it('should handle system stats updates', async () => {
      const updatedStats = {
        system: {
          os: 'Windows',
          python_version: '3.11.0',
          embedded_python: false,
          comfyui_version: '1.1.0',
          pytorch_version: '2.1.0',
          required_frontend_version: '1.25.0',
          argv: [],
          ram_total: 16000000000,
          ram_free: 7000000000
        },
        devices: []
      }

      vi.mocked(api.getSystemStats).mockResolvedValue(updatedStats)

      await store.refetchSystemStats()

      expect(store.systemStats).toEqual(updatedStats)
      expect(store.isLoading).toBe(false)
      expect(store.error).toBeUndefined()
      expect(store.isInitialized).toBe(true)
      expect(api.getSystemStats).toHaveBeenCalled()
    })
  })

  describe('getFormFactor', () => {
    beforeEach(() => {
      // Reset systemStats for each test
      store.systemStats = null
    })

    it('should return "other" when systemStats is null', () => {
      expect(store.getFormFactor()).toBe('other')
    })

    it('should return "other" when os is not available', () => {
      store.systemStats = {
        system: {
          python_version: '3.10.0',
          embedded_python: false,
          comfyui_version: '1.0.0',
          pytorch_version: '2.0.0',
          argv: [],
          ram_total: 16000000000,
          ram_free: 8000000000
        } as Partial<SystemStats['system']> as SystemStats['system'],
        devices: []
      }

      expect(store.getFormFactor()).toBe('other')
    })

    describe('desktop environment', () => {
      beforeEach(() => {
        mockData.isDesktop = true
      })

      it('should return "desktop-win" for Windows desktop', () => {
        store.systemStats = {
          system: {
            os: 'Windows 11',
            python_version: '3.10.0',
            embedded_python: false,
            comfyui_version: '1.0.0',
            pytorch_version: '2.0.0',
            argv: [],
            ram_total: 16000000000,
            ram_free: 8000000000
          },
          devices: []
        }

        expect(store.getFormFactor()).toBe('desktop-win')
      })

      it('should return "desktop-win" for the os that ComfyUI reports on Windows', () => {
        store.systemStats = {
          system: {
            os: 'win32',
            python_version: '3.10.0',
            embedded_python: false,
            comfyui_version: '1.0.0',
            pytorch_version: '2.0.0',
            argv: [],
            ram_total: 16000000000,
            ram_free: 8000000000
          },
          devices: []
        }

        expect(store.getFormFactor()).toBe('desktop-win')
      })

      it('should return "desktop-mac" for macOS desktop', () => {
        store.systemStats = {
          system: {
            os: 'Darwin 22.0.0',
            python_version: '3.10.0',
            embedded_python: false,
            comfyui_version: '1.0.0',
            pytorch_version: '2.0.0',
            argv: [],
            ram_total: 16000000000,
            ram_free: 8000000000
          },
          devices: []
        }

        expect(store.getFormFactor()).toBe('desktop-mac')
      })

      it('should return "desktop-mac" for Mac desktop', () => {
        store.systemStats = {
          system: {
            os: 'Mac OS X 13.0',
            python_version: '3.10.0',
            embedded_python: false,
            comfyui_version: '1.0.0',
            pytorch_version: '2.0.0',
            argv: [],
            ram_total: 16000000000,
            ram_free: 8000000000
          },
          devices: []
        }

        expect(store.getFormFactor()).toBe('desktop-mac')
      })

      it('should return "desktop-linux" for Linux desktop', () => {
        store.systemStats = {
          system: {
            os: 'Linux',
            python_version: '3.10.0',
            embedded_python: false,
            comfyui_version: '1.0.0',
            pytorch_version: '2.0.0',
            argv: [],
            ram_total: 16000000000,
            ram_free: 8000000000
          },
          devices: []
        }

        expect(store.getFormFactor()).toBe('desktop-linux')
      })

      it('should return "other" for unknown desktop OS', () => {
        store.systemStats = {
          system: {
            os: 'FreeBSD',
            python_version: '3.10.0',
            embedded_python: false,
            comfyui_version: '1.0.0',
            pytorch_version: '2.0.0',
            argv: [],
            ram_total: 16000000000,
            ram_free: 8000000000
          },
          devices: []
        }

        expect(store.getFormFactor()).toBe('other')
      })
    })

    describe('git environment (non-desktop)', () => {
      beforeEach(() => {
        mockData.isDesktop = false
      })

      it('should return "git-windows" for Windows git', () => {
        store.systemStats = {
          system: {
            os: 'Windows 11',
            python_version: '3.10.0',
            embedded_python: false,
            comfyui_version: '1.0.0',
            pytorch_version: '2.0.0',
            argv: [],
            ram_total: 16000000000,
            ram_free: 8000000000
          },
          devices: []
        }

        expect(store.getFormFactor()).toBe('git-windows')
      })

      it('should return "git-windows" for the os that ComfyUI reports on Windows', () => {
        store.systemStats = {
          system: {
            os: 'win32',
            python_version: '3.10.0',
            embedded_python: false,
            comfyui_version: '1.0.0',
            pytorch_version: '2.0.0',
            argv: [],
            ram_total: 16000000000,
            ram_free: 8000000000
          },
          devices: []
        }

        expect(store.getFormFactor()).toBe('git-windows')
      })

      it('should return "git-mac" for the os that ComfyUI reports on macOS', () => {
        store.systemStats = {
          system: {
            os: 'darwin',
            python_version: '3.10.0',
            embedded_python: false,
            comfyui_version: '1.0.0',
            pytorch_version: '2.0.0',
            argv: [],
            ram_total: 16000000000,
            ram_free: 8000000000
          },
          devices: []
        }

        expect(store.getFormFactor()).toBe('git-mac')
      })

      it('should return "git-mac" for macOS git', () => {
        store.systemStats = {
          system: {
            os: 'Darwin 22.0.0',
            python_version: '3.10.0',
            embedded_python: false,
            comfyui_version: '1.0.0',
            pytorch_version: '2.0.0',
            argv: [],
            ram_total: 16000000000,
            ram_free: 8000000000
          },
          devices: []
        }

        expect(store.getFormFactor()).toBe('git-mac')
      })

      it('should return "git-linux" for Linux git', () => {
        store.systemStats = {
          system: {
            os: 'linux Ubuntu 22.04',
            python_version: '3.10.0',
            embedded_python: false,
            comfyui_version: '1.0.0',
            pytorch_version: '2.0.0',
            argv: [],
            ram_total: 16000000000,
            ram_free: 8000000000
          },
          devices: []
        }

        expect(store.getFormFactor()).toBe('git-linux')
      })

      it('should return "other" for unknown git OS', () => {
        store.systemStats = {
          system: {
            os: 'FreeBSD',
            python_version: '3.10.0',
            embedded_python: false,
            comfyui_version: '1.0.0',
            pytorch_version: '2.0.0',
            argv: [],
            ram_total: 16000000000,
            ram_free: 8000000000
          },
          devices: []
        }

        expect(store.getFormFactor()).toBe('other')
      })
    })

    describe('install that Comfy Desktop manages', () => {
      beforeEach(() => {
        mockData.isDesktop = false
      })

      it.for([
        ['win32', 'local-desktop2-standalone', 'desktop-win'],
        ['darwin', 'local-desktop2-standalone', 'desktop-mac'],
        ['linux', 'local-desktop2-standalone', 'desktop-linux'],
        ['linux', 'local-git', 'git-linux'],
        ['win32', 'local-portable', 'git-windows']
      ])(
        'should return for os %s and deploy environment %s: %s',
        ([os, deploy_environment, expected]) => {
          store.systemStats = {
            system: {
              os,
              deploy_environment,
              python_version: '3.10.0',
              embedded_python: false,
              comfyui_version: '1.0.0',
              pytorch_version: '2.0.0',
              argv: [],
              ram_total: 16000000000,
              ram_free: 8000000000
            },
            devices: []
          }

          expect(store.getFormFactor()).toBe(expected)
        }
      )
    })

    describe('case insensitive OS detection', () => {
      beforeEach(() => {
        mockData.isDesktop = false
      })

      it('should handle uppercase OS names', () => {
        store.systemStats = {
          system: {
            os: 'WINDOWS',
            python_version: '3.10.0',
            embedded_python: false,
            comfyui_version: '1.0.0',
            pytorch_version: '2.0.0',
            argv: [],
            ram_total: 16000000000,
            ram_free: 8000000000
          },
          devices: []
        }

        expect(store.getFormFactor()).toBe('git-windows')
      })

      it('should handle mixed case OS names', () => {
        store.systemStats = {
          system: {
            os: 'LiNuX',
            python_version: '3.10.0',
            embedded_python: false,
            comfyui_version: '1.0.0',
            pytorch_version: '2.0.0',
            argv: [],
            ram_total: 16000000000,
            ram_free: 8000000000
          },
          devices: []
        }

        expect(store.getFormFactor()).toBe('git-linux')
      })
    })
  })
})
