import { render } from '@testing-library/vue'
import { compare, valid } from 'semver'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'

import type { components } from '@/types/comfyRegistryTypes'
import { useInstalledPacks } from '@/platform/customNodes/manager/composables/nodePack/useInstalledPacks'
import { useUpdateAvailableNodes } from '@/platform/customNodes/manager/composables/nodePack/useUpdateAvailableNodes'
import { useComfyManagerStore } from '@/platform/customNodes/manager/stores/comfyManagerStore'

vi.mock(
  import('@/platform/customNodes/manager/composables/nodePack/useInstalledPacks'),

  () => ({
    useInstalledPacks: vi.fn(),
  }),
)

vi.mock(import('semver'), () => ({
  compare: vi.fn(),
  valid: vi.fn(),
}))

const mockUseInstalledPacks = vi.mocked(useInstalledPacks)

const mockSemverCompare = vi.mocked(compare)
const mockSemverValid = vi.mocked(valid)

type InstalledPacksReturn = ReturnType<typeof useInstalledPacks>

function createMockInstalledPacksReturn(
  overrides: Partial<InstalledPacksReturn> = {},
): InstalledPacksReturn {
  return {
    installedPacks: ref([]),
    isLoading: ref(false),
    isReady: ref(false),
    error: ref(null),
    startFetchInstalled: vi.fn(),
    installedPacksWithVersions: ref([]),
    filterInstalledPack: vi.fn(),
    ...overrides,
  } as Partial<InstalledPacksReturn> as InstalledPacksReturn
}

function mountUpdateAvailableNodes() {
  let result: ReturnType<typeof useUpdateAvailableNodes> | undefined
  render({
    setup() {
      result = useUpdateAvailableNodes()
      return () => null
    },
  })

  if (!result) throw new Error('Failed to mount update-available nodes')
  return result
}

describe('useUpdateAvailableNodes', () => {
  const mockInstalledPacks = [
    {
      id: 'pack-1',
      name: 'Outdated Pack',
      latest_version: { version: '2.0.0' },
    } as components['schemas']['Node'],
    {
      id: 'pack-2',
      name: 'Up to Date Pack',
      latest_version: { version: '1.0.0' },
    } as components['schemas']['Node'],
    {
      id: 'pack-3',
      name: 'Nightly Pack',
      latest_version: { version: '1.5.0' },
    } as components['schemas']['Node'],
    {
      id: 'pack-4',
      name: 'No Latest Version',
      latest_version: undefined,
    } as components['schemas']['Node'],
  ]

  const mockStartFetchInstalled = vi.fn()

  beforeEach(() => {
    vi.mocked(useComfyManagerStore().isPackInstalled).mockReturnValue(true)
    vi.mocked(useComfyManagerStore().isPackEnabled).mockReturnValue(true)
    vi.mocked(
      useComfyManagerStore().getInstalledPackVersion,
    ).mockImplementation((id) => {
      switch (id) {
        case 'pack-1':
          return '1.0.0'
        case 'pack-2':
          return '1.0.0'
        case 'pack-3':
          return 'nightly-abc123'
        case 'pack-4':
          return '1.0.0'
        default:
          return '1.0.0'
      }
    })

    mockSemverValid.mockImplementation((version) => {
      return version &&
        typeof version === 'string' &&
        !version.includes('nightly')
        ? version
        : null
    })

    mockSemverCompare.mockImplementation((latest, installed) => {
      if (latest === '2.0.0' && installed === '1.0.0') return 1
      if (latest === '1.0.0' && installed === '1.0.0') return 0
      return 0
    })

    mockUseInstalledPacks.mockReturnValue(
      createMockInstalledPacksReturn({
        startFetchInstalled: mockStartFetchInstalled,
      }),
    )
  })

  describe('core filtering logic', () => {
    it('identifies outdated packs correctly', () => {
      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          installedPacks: ref(mockInstalledPacks),
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      const { updateAvailableNodePacks } = mountUpdateAvailableNodes()

      expect(updateAvailableNodePacks.value).toHaveLength(1)
      expect(updateAvailableNodePacks.value[0].id).toBe('pack-1')
    })

    it('excludes up-to-date packs', () => {
      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          installedPacks: ref([mockInstalledPacks[1]]),
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      const { updateAvailableNodePacks } = mountUpdateAvailableNodes()

      expect(updateAvailableNodePacks.value).toHaveLength(0)
    })

    it('excludes nightly packs from updates', () => {
      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          installedPacks: ref([mockInstalledPacks[2]]),
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      const { updateAvailableNodePacks } = mountUpdateAvailableNodes()

      expect(updateAvailableNodePacks.value).toHaveLength(0)
    })

    it('excludes packs with no latest version', () => {
      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          installedPacks: ref([mockInstalledPacks[3]]),
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      const { updateAvailableNodePacks } = mountUpdateAvailableNodes()

      expect(updateAvailableNodePacks.value).toHaveLength(0)
    })

    it('excludes uninstalled packs', () => {
      vi.mocked(useComfyManagerStore().isPackInstalled).mockReturnValue(false)
      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          installedPacks: ref(mockInstalledPacks),
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      const { updateAvailableNodePacks } = mountUpdateAvailableNodes()

      expect(updateAvailableNodePacks.value).toHaveLength(0)
    })

    it('returns empty array when no installed packs exist', () => {
      const { updateAvailableNodePacks } = mountUpdateAvailableNodes()

      expect(updateAvailableNodePacks.value).toEqual([])
    })
  })

  describe('hasUpdateAvailable computed', () => {
    it('returns true when updates are available', () => {
      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          installedPacks: ref([mockInstalledPacks[0]]),
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      const { hasUpdateAvailable } = mountUpdateAvailableNodes()

      expect(hasUpdateAvailable.value).toBe(true)
    })

    it('returns false when no updates are available', () => {
      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          installedPacks: ref([mockInstalledPacks[1]]),
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      const { hasUpdateAvailable } = mountUpdateAvailableNodes()

      expect(hasUpdateAvailable.value).toBe(false)
    })
  })

  describe('automatic data fetching', () => {
    it('fetches installed packs automatically when none exist', () => {
      mountUpdateAvailableNodes()

      expect(mockStartFetchInstalled).toHaveBeenCalledOnce()
    })

    it('does not fetch when packs already exist', () => {
      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          installedPacks: ref(mockInstalledPacks),
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      mountUpdateAvailableNodes()

      expect(mockStartFetchInstalled).not.toHaveBeenCalled()
    })

    it('does not fetch when already loading', () => {
      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          isLoading: ref(true),
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      mountUpdateAvailableNodes()

      expect(mockStartFetchInstalled).not.toHaveBeenCalled()
    })
  })

  describe('state management', () => {
    it('exposes loading state from useInstalledPacks', () => {
      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          isLoading: ref(true),
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      const { isLoading } = mountUpdateAvailableNodes()

      expect(isLoading.value).toBe(true)
    })

    it('exposes error state from useInstalledPacks', () => {
      const testError = 'Failed to fetch installed packs'
      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          error: ref(testError),
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      const { error } = mountUpdateAvailableNodes()

      expect(error.value).toBe(testError)
    })
  })

  describe('reactivity', () => {
    it('updates when installed packs change', async () => {
      const installedPacksRef = ref<components['schemas']['Node'][]>([])
      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          installedPacks: installedPacksRef,
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      const { updateAvailableNodePacks, hasUpdateAvailable } =
        mountUpdateAvailableNodes()

      expect(updateAvailableNodePacks.value).toEqual([])
      expect(hasUpdateAvailable.value).toBe(false)

      installedPacksRef.value = [mockInstalledPacks[0]]
      await nextTick()

      expect(updateAvailableNodePacks.value).toHaveLength(1)
      expect(hasUpdateAvailable.value).toBe(true)
    })
  })

  describe('enabledUpdateAvailableNodePacks', () => {
    it('returns only enabled packs with updates', () => {
      vi.mocked(useComfyManagerStore().isPackEnabled).mockImplementation(
        (id) => {
          return id !== 'pack-1'
        },
      )

      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          installedPacks: ref([mockInstalledPacks[0], mockInstalledPacks[1]]),
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      const { updateAvailableNodePacks, enabledUpdateAvailableNodePacks } =
        mountUpdateAvailableNodes()

      expect(updateAvailableNodePacks.value).toHaveLength(1)
      expect(updateAvailableNodePacks.value[0].id).toBe('pack-1')

      expect(enabledUpdateAvailableNodePacks.value).toHaveLength(0)
    })

    it('returns all packs when all are enabled', () => {
      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          installedPacks: ref([mockInstalledPacks[0]]),
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      const { updateAvailableNodePacks, enabledUpdateAvailableNodePacks } =
        mountUpdateAvailableNodes()

      expect(updateAvailableNodePacks.value).toHaveLength(1)
      expect(enabledUpdateAvailableNodePacks.value).toHaveLength(1)
      expect(enabledUpdateAvailableNodePacks.value[0].id).toBe('pack-1')
    })
  })

  describe('hasDisabledUpdatePacks', () => {
    it('returns true when there are disabled packs with updates', () => {
      vi.mocked(useComfyManagerStore().isPackEnabled).mockImplementation(
        (id) => {
          return id !== 'pack-1'
        },
      )

      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          installedPacks: ref([mockInstalledPacks[0]]),
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      const { hasDisabledUpdatePacks } = mountUpdateAvailableNodes()

      expect(hasDisabledUpdatePacks.value).toBe(true)
    })

    it('returns false when all packs with updates are enabled', () => {
      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          installedPacks: ref([mockInstalledPacks[0]]),
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      const { hasDisabledUpdatePacks } = mountUpdateAvailableNodes()

      expect(hasDisabledUpdatePacks.value).toBe(false)
    })

    it('returns false when no packs have updates', () => {
      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          installedPacks: ref([mockInstalledPacks[1]]),
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      const { hasDisabledUpdatePacks } = mountUpdateAvailableNodes()

      expect(hasDisabledUpdatePacks.value).toBe(false)
    })
  })

  describe('hasUpdateAvailable with disabled packs', () => {
    it('returns false when only disabled packs have updates', () => {
      vi.mocked(useComfyManagerStore().isPackEnabled).mockReturnValue(false)

      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          installedPacks: ref([mockInstalledPacks[0]]),
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      const { hasUpdateAvailable } = mountUpdateAvailableNodes()

      expect(hasUpdateAvailable.value).toBe(false)
    })

    it('returns true when at least one enabled pack has updates', () => {
      vi.mocked(useComfyManagerStore().isPackEnabled).mockImplementation(
        (id) => {
          return id === 'pack-1'
        },
      )

      mockUseInstalledPacks.mockReturnValue(
        createMockInstalledPacksReturn({
          installedPacks: ref([mockInstalledPacks[0]]),
          startFetchInstalled: mockStartFetchInstalled,
        }),
      )

      const { hasUpdateAvailable } = mountUpdateAvailableNodes()

      expect(hasUpdateAvailable.value).toBe(true)
    })
  })
})
