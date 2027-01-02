import { useTelemetry } from '@comfyorg/telemetry'
import { fromPartial } from '@total-typescript/shoehorn'
import { createSharedComposable, until, useStorage } from '@vueuse/core'
import type { User } from 'firebase/auth'
import { compare, valid } from 'semver'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'
import type { Ref } from 'vue'

import { useCloudWebSessionStore } from '@/platform/auth/session/cloudWebSessionStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useOnboardingOverlayStore } from '@/platform/onboarding/onboardingOverlayStore'
import { useOnboardingTourStore } from '@/platform/onboarding/onboardingTourStore'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { ReleaseNote } from '@/platform/updates/common/releaseService'
import { useReleaseService } from '@/platform/updates/common/releaseService'
import { useReleaseStore } from '@/platform/updates/common/releaseStore'
import { useSystemStatsStore } from '@/stores/systemStatsStore'

// Mock the dependencies
vi.mock(import('semver'), () => ({
  compare: vi.fn(),
  valid: vi.fn(() => '1.0.0'),
}))

const mockData = vi.hoisted(() => ({ isDesktop: true, isCloud: false }))

vi.mock(import('@/platform/distribution/types'), () => ({
  get isDesktop() {
    return mockData.isDesktop
  },
  get isCloud() {
    return mockData.isCloud
  },
}))

vi.mock(import('@comfyorg/telemetry'))

const mockReportError = vi.hoisted(() => vi.fn())
vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: mockReportError,
}))

// getReleases is shared so tests can stub it, while each service instance
// keeps its own error, as the real composable does.
vi.mock(import('@/platform/updates/common/releaseService'), () => {
  const getReleases = vi.fn()
  const isLoading = ref(false)
  return {
    useReleaseService: () => ({
      getReleases,
      isLoading,
      error: ref<string | null>(null),
    }),
  }
})

type ServiceThis = { error: Ref<string | null> }

/** A getReleases stub that fails the way the real service does. */
function failWith(message: string) {
  return function (this: ServiceThis) {
    this.error.value = message
    return Promise.resolve(null)
  }
}

vi.mock(import('firebase/auth'))

vi.mock(import('@vueuse/core'), { spy: true })
vi.mocked(useStorage).mockReturnValue(ref({}))
vi.mocked(createSharedComposable).mockImplementation((fn) => fn)

function signIn(uid: string | null) {
  useAuthStore().currentUser = uid ? fromPartial<User>({ uid }) : null
}

beforeEach(() => {
  const get = vi.fn((key: string) => {
    if (key === 'Comfy.Notification.ShowVersionUpdates') return true
    return null
  })
  vi.mocked(useSettingStore().get).mockImplementation(get)
  vi.mocked(useSettingStore().set).mockResolvedValue({ status: 'saved' })
  vi.mocked(useSettingStore().setMany).mockResolvedValue(undefined)
  vi.mocked(useReleaseService().getReleases).mockResolvedValue(null)
  const getFormFactor = vi.fn(() => 'git-windows')
  useSystemStatsStore().systemStats = fromPartial({
    system: { comfyui_version: '1.0.0', argv: [] },
  })
  useSystemStatsStore().isInitialized = true
  vi.mocked(useSystemStatsStore().refetchSystemStats).mockResolvedValue(null)
  vi.mocked(useSystemStatsStore().getFormFactor).mockImplementation(
    getFormFactor,
  )
})

describe('useReleaseStore', () => {
  let activeTour: Ref<ReturnType<typeof useOnboardingTourStore>['activeTour']>
  let overlayActive: Ref<boolean>
  const mockRelease = {
    id: 1,
    project: 'comfyui' as const,
    version: '1.2.0',
    content: 'New features and improvements',
    published_at: '2023-12-01T00:00:00Z',
    attention: 'high' as const,
  }

  beforeEach(() => {
    mockData.isCloud = false
    activeTour = ref(null)
    vi.spyOn(useOnboardingTourStore(), 'activeTour', 'get').mockImplementation(
      () => activeTour.value,
    )
    overlayActive = ref(false)
    vi.spyOn(useOnboardingOverlayStore(), 'active', 'get').mockImplementation(
      () => overlayActive.value,
    )
  })

  describe('initial state', () => {
    it('should initialize with default state', () => {
      const store = useReleaseStore()
      expect(store.releases).toEqual([])
      expect(store.isLoading).toBe(false)
      expect(store.error).toBeNull()
    })
  })

  describe('computed properties', () => {
    it('should return most recent release', () => {
      const store = useReleaseStore()
      const olderRelease = {
        ...mockRelease,
        id: 2,
        version: '1.1.0',
        published_at: '2023-11-01T00:00:00Z',
      }

      store.releases = [mockRelease, olderRelease]
      expect(store.recentRelease).toEqual(mockRelease)
    })

    it('should return 3 most recent releases', () => {
      const store = useReleaseStore()
      const releases = [
        mockRelease,
        { ...mockRelease, id: 2, version: '1.1.0' },
        { ...mockRelease, id: 3, version: '1.0.0' },
        { ...mockRelease, id: 4, version: '0.9.0' },
      ]

      store.releases = releases
      expect(store.recentReleases).toEqual(releases.slice(0, 3))
    })

    it('should show update button (shouldShowUpdateButton)', () => {
      const store = useReleaseStore()
      vi.mocked(compare).mockReturnValue(1) // newer version available

      store.releases = [mockRelease]
      expect(store.shouldShowUpdateButton).toBe(true)
    })

    it('should not show update button when no new version', () => {
      const store = useReleaseStore()
      vi.mocked(compare).mockReturnValue(-1) // current version is newer

      store.releases = [mockRelease]
      expect(store.shouldShowUpdateButton).toBe(false)
    })
  })

  describe('showVersionUpdates setting', () => {
    describe('when notifications are enabled', () => {
      beforeEach(() => {
        const settingStore = useSettingStore()
        vi.mocked(settingStore.get).mockImplementation((key: string) => {
          if (key === 'Comfy.Notification.ShowVersionUpdates') return true
          return null
        })
      })

      it('should show toast for medium/high attention releases', () => {
        const store = useReleaseStore()
        vi.mocked(compare).mockReturnValue(1)
        store.releases = [mockRelease]

        expect(store.shouldShowToast).toBe(true)
      })

      it('should not show toast for low attention releases', () => {
        const store = useReleaseStore()
        vi.mocked(compare).mockReturnValue(1)

        const lowAttentionRelease = {
          ...mockRelease,
          attention: 'low' as const,
        }

        store.releases = [lowAttentionRelease]

        expect(store.shouldShowToast).toBe(false)
      })

      it('should show red dot for new versions', () => {
        const store = useReleaseStore()
        store.releases = [mockRelease]
        vi.mocked(compare).mockReturnValue(1)

        expect(store.shouldShowRedDot).toBe(true)
      })

      it('should show popup for latest version', () => {
        const store = useReleaseStore()
        store.releases = [mockRelease]
        const systemStatsStore = useSystemStatsStore()
        systemStatsStore.systemStats!.system.comfyui_version = '1.2.0'

        vi.mocked(compare).mockReturnValue(0)

        expect(store.shouldShowPopup).toBe(true)
      })

      it('should fetch releases during initialization', async () => {
        const store = useReleaseStore()
        const releaseService = useReleaseService()
        vi.mocked(releaseService.getReleases).mockResolvedValue([mockRelease])

        await store.initialize()

        expect(releaseService.getReleases).toHaveBeenCalledWith(
          {
            project: 'comfyui',
            current_version: '1.0.0',
            form_factor: 'git-windows',
            locale: 'en',
          },
          { deployEnvironment: undefined },
        )
      })
    })

    describe('when notifications are disabled', () => {
      beforeEach(() => {
        const settingStore = useSettingStore()
        vi.mocked(settingStore.get).mockImplementation((key: string) => {
          if (key === 'Comfy.Notification.ShowVersionUpdates') return false
          return null
        })
      })

      it('should not show toast even with new version available', () => {
        const store = useReleaseStore()
        store.releases = [mockRelease]
        vi.mocked(compare).mockReturnValue(1)

        expect(store.shouldShowToast).toBe(false)
      })

      it('should not show red dot even with new version available', () => {
        const store = useReleaseStore()
        store.releases = [mockRelease]
        vi.mocked(compare).mockReturnValue(1)

        expect(store.shouldShowRedDot).toBe(false)
      })

      it('should not show popup even for latest version', () => {
        const store = useReleaseStore()
        store.releases = [mockRelease]
        const systemStatsStore = useSystemStatsStore()
        systemStatsStore.systemStats!.system.comfyui_version = '1.2.0'

        vi.mocked(compare).mockReturnValue(0)

        expect(store.shouldShowPopup).toBe(false)
      })

      it('should skip fetching releases during initialization', async () => {
        const store = useReleaseStore()
        const releaseService = useReleaseService()
        await store.initialize()

        expect(releaseService.getReleases).not.toHaveBeenCalled()
      })

      it('should not fetch releases when calling fetchReleases directly', async () => {
        const store = useReleaseStore()
        const releaseService = useReleaseService()
        await store.fetchReleases()

        expect(releaseService.getReleases).not.toHaveBeenCalled()
        expect(store.isLoading).toBe(false)
      })
    })
  })

  describe('release initialization', () => {
    it('should fetch releases successfully', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      vi.mocked(releaseService.getReleases).mockResolvedValue([mockRelease])

      await store.initialize()

      expect(releaseService.getReleases).toHaveBeenCalledWith(
        {
          project: 'comfyui',
          current_version: '1.0.0',
          form_factor: 'git-windows',
          locale: 'en',
        },
        { deployEnvironment: undefined },
      )
      expect(store.releases).toEqual([mockRelease])
    })

    it('should include form_factor in API call', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      const systemStatsStore = useSystemStatsStore()
      vi.mocked(systemStatsStore.getFormFactor).mockReturnValue('desktop-mac')
      vi.mocked(releaseService.getReleases).mockResolvedValue([mockRelease])

      await store.initialize()

      expect(releaseService.getReleases).toHaveBeenCalledWith(
        {
          project: 'comfyui',
          current_version: '1.0.0',
          form_factor: 'desktop-mac',
          locale: 'en',
        },
        { deployEnvironment: undefined },
      )
    })

    it('should pass deploy_environment from system stats', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      const systemStatsStore = useSystemStatsStore()
      systemStatsStore.systemStats!.system.deploy_environment = 'local-desktop'
      vi.mocked(releaseService.getReleases).mockResolvedValue([mockRelease])

      await store.initialize()

      expect(releaseService.getReleases).toHaveBeenCalledWith(
        expect.anything(),
        { deployEnvironment: 'local-desktop' },
      )
    })

    it('should skip fetching when --disable-api-nodes is present', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      const systemStatsStore = useSystemStatsStore()
      systemStatsStore.systemStats!.system.argv = ['--disable-api-nodes']

      await store.initialize()

      expect(releaseService.getReleases).not.toHaveBeenCalled()
      expect(store.isLoading).toBe(false)
    })

    it('should skip fetching when --disable-api-nodes is one of multiple args', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      const systemStatsStore = useSystemStatsStore()
      systemStatsStore.systemStats!.system.argv = [
        '--port',
        '8080',
        '--disable-api-nodes',
        '--verbose',
      ]

      await store.initialize()

      expect(releaseService.getReleases).not.toHaveBeenCalled()
      expect(store.isLoading).toBe(false)
    })

    it('should fetch normally when --disable-api-nodes is not present', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      const systemStatsStore = useSystemStatsStore()
      systemStatsStore.systemStats!.system.argv = [
        '--port',
        '8080',
        '--verbose',
      ]
      vi.mocked(releaseService.getReleases).mockResolvedValue([mockRelease])

      await store.initialize()

      expect(releaseService.getReleases).toHaveBeenCalled()
      expect(store.releases).toEqual([mockRelease])
    })

    it('should fetch normally when argv is undefined', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      const systemStatsStore = useSystemStatsStore()
      // TODO: Consider deleting this test since the types have to be violated for it to be relevant
      delete (systemStatsStore.systemStats!.system as { argv?: string[] }).argv
      vi.mocked(releaseService.getReleases).mockResolvedValue([mockRelease])

      await store.initialize()

      expect(releaseService.getReleases).toHaveBeenCalled()
      expect(store.releases).toEqual([mockRelease])
    })

    it('should handle API errors gracefully', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      vi.mocked(releaseService.getReleases).mockImplementation(
        failWith('API Error'),
      )

      await store.initialize()

      expect(store.releases).toEqual([])
      expect(store.error).toBe('API Error')
    })

    it('keeps releases an array when the response carries no payload', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      vi.mocked(releaseService.getReleases).mockResolvedValue(null)

      await store.initialize()
      await nextTick()

      expect(store.releases).toEqual([])
      expect(store.recentRelease).toBeNull()
    })

    it('should handle non-Error objects', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      vi.mocked(releaseService.getReleases).mockRejectedValue('String error')

      await store.initialize()

      expect(store.error).toBe('Unknown error occurred')
    })

    it('should set loading state correctly', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      let resolvePromise: (value: ReleaseNote[] | null) => void
      const promise = new Promise<ReleaseNote[] | null>((resolve) => {
        resolvePromise = resolve
      })

      vi.mocked(releaseService.getReleases).mockReturnValue(promise)

      const initPromise = store.initialize()
      expect(store.isLoading).toBe(true)

      resolvePromise!([mockRelease])
      await initPromise

      expect(store.isLoading).toBe(false)
    })

    it('should fetch system stats if not available', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      const systemStatsStore = useSystemStatsStore()
      systemStatsStore.systemStats = null
      systemStatsStore.isInitialized = false
      vi.mocked(releaseService.getReleases).mockResolvedValue([mockRelease])

      await store.initialize()

      expect(until).toHaveBeenCalled()
      expect(releaseService.getReleases).toHaveBeenCalled()
    })

    it('should not set loading state when notifications disabled', async () => {
      const settingStore = useSettingStore()
      vi.mocked(settingStore.get).mockImplementation((key: string) => {
        if (key === 'Comfy.Notification.ShowVersionUpdates') return false
        return null
      })
      const store = useReleaseStore()
      const releaseService = useReleaseService()

      await store.initialize()

      expect(store.isLoading).toBe(false)
      expect(releaseService.getReleases).not.toHaveBeenCalled()
    })
  })

  describe('--disable-api-nodes argument handling', () => {
    it('should skip fetchReleases when --disable-api-nodes is present', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      const systemStatsStore = useSystemStatsStore()
      systemStatsStore.systemStats!.system.argv = ['--disable-api-nodes']

      await store.fetchReleases()

      expect(releaseService.getReleases).not.toHaveBeenCalled()
      expect(store.isLoading).toBe(false)
    })

    it('should skip fetchReleases when --disable-api-nodes is among other args', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      const systemStatsStore = useSystemStatsStore()
      systemStatsStore.systemStats!.system.argv = [
        '--port',
        '8080',
        '--disable-api-nodes',
        '--verbose',
      ]

      await store.fetchReleases()

      expect(releaseService.getReleases).not.toHaveBeenCalled()
      expect(store.isLoading).toBe(false)
    })

    it('should proceed with fetchReleases when --disable-api-nodes is not present', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      const systemStatsStore = useSystemStatsStore()
      systemStatsStore.systemStats!.system.argv = [
        '--port',
        '8080',
        '--verbose',
      ]
      vi.mocked(releaseService.getReleases).mockResolvedValue([mockRelease])

      await store.fetchReleases()

      expect(releaseService.getReleases).toHaveBeenCalled()
    })

    it('should proceed with fetchReleases when argv is undefined', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      const systemStatsStore = useSystemStatsStore()
      delete (systemStatsStore.systemStats!.system as { argv?: string[] }).argv
      vi.mocked(releaseService.getReleases).mockResolvedValue([mockRelease])

      await store.fetchReleases()

      expect(releaseService.getReleases).toHaveBeenCalled()
    })

    it('should proceed with fetchReleases when system stats are not available', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      const systemStatsStore = useSystemStatsStore()
      systemStatsStore.systemStats = null
      systemStatsStore.isInitialized = false
      vi.mocked(releaseService.getReleases).mockResolvedValue([mockRelease])

      await store.fetchReleases()

      expect(until).toHaveBeenCalled()
      expect(releaseService.getReleases).toHaveBeenCalled()
    })
  })

  describe('action handlers', () => {
    it('should handle skip release', async () => {
      const store = useReleaseStore()
      store.releases = [mockRelease]
      const settingStore = useSettingStore()
      store.handleSkipRelease('1.2.0')

      expect(settingStore.setManyInBackground).toHaveBeenCalledWith({
        'Comfy.Release.Version': '1.2.0',
        'Comfy.Release.Status': 'skipped',
        'Comfy.Release.Timestamp': expect.any(Number),
      })
    })

    it('should handle show changelog', async () => {
      const store = useReleaseStore()
      store.releases = [mockRelease]
      const settingStore = useSettingStore()
      store.handleShowChangelog('1.2.0', 'red_dot')

      expect(settingStore.setManyInBackground).toHaveBeenCalledWith({
        'Comfy.Release.Version': '1.2.0',
        'Comfy.Release.Status': 'changelog seen',
        'Comfy.Release.Timestamp': expect.any(Number),
      })
    })

    it('should handle whats new seen', async () => {
      const store = useReleaseStore()
      store.releases = [mockRelease]
      const settingStore = useSettingStore()
      store.handleWhatsNewSeen('1.2.0')

      expect(settingStore.setManyInBackground).toHaveBeenCalledWith({
        'Comfy.Release.Version': '1.2.0',
        'Comfy.Release.Status': "what's new seen",
        'Comfy.Release.Timestamp': expect.any(Number),
      })
    })

    it('remembers the closed note by document ID, newest last and bounded', async () => {
      const settingStore = useSettingStore()
      const earlier = Array.from({ length: 20 }, (_, i) => `doc-${i}`)
      vi.mocked(settingStore.get).mockImplementation((key: string) => {
        if (key === 'Comfy.Notification.ShowVersionUpdates') return true
        if (key === 'Comfy.Release.SeenNoteIds') return earlier
        return null
      })
      const store = useReleaseStore()
      store.releases = [{ ...mockRelease, document_id: 'doc-3' }]

      store.handleWhatsNewSeen('1.2.0')

      const saved = vi.mocked(settingStore.setManyInBackground).mock.calls[0][0]
      expect(saved['Comfy.Release.SeenNoteIds']).toEqual([
        ...earlier.filter((id) => id !== 'doc-3'),
        'doc-3',
      ])
    })
  })

  describe("What's New seen tracking", () => {
    const general = {
      ...mockRelease,
      id: 3760,
      document_id: 'doc-general',
      targeted: false,
    }
    const targeted = {
      ...mockRelease,
      id: 3761,
      document_id: 'doc-targeted',
      targeted: true,
    }

    function seen(settings: {
      version?: string
      status?: string
      noteIds?: string[]
    }) {
      vi.mocked(useSettingStore().get).mockImplementation((key: string) => {
        if (key === 'Comfy.Notification.ShowVersionUpdates') return true
        if (key === 'Comfy.Release.Version') return settings.version ?? null
        if (key === 'Comfy.Release.Status') return settings.status ?? null
        if (key === 'Comfy.Release.SeenNoteIds') return settings.noteIds ?? []
        return null
      })
    }

    beforeEach(() => {
      useSystemStatsStore().systemStats!.system.comfyui_version = '1.2.0'
      vi.mocked(compare).mockReturnValue(0)
    })

    it('hides a note the user already closed', () => {
      seen({ noteIds: ['doc-general'] })
      const store = useReleaseStore()
      store.releases = [general]

      expect(store.shouldShowPopup).toBe(false)
    })

    it('keeps a closed note hidden in another language (new id, same document)', () => {
      seen({ noteIds: ['doc-general'] })
      const store = useReleaseStore()
      store.releases = [{ ...general, id: 3763 }]

      expect(store.shouldShowPopup).toBe(false)
    })

    it('shows a targeted note to someone who closed that version before IDs were stored', () => {
      seen({ version: '1.2.0', status: "what's new seen" })
      const store = useReleaseStore()
      store.releases = [targeted, general]

      expect(store.shouldShowPopup).toBe(true)
    })

    it('still hides an untargeted note closed before IDs were stored', () => {
      seen({ version: '1.2.0', status: "what's new seen" })
      const store = useReleaseStore()
      store.releases = [general]

      expect(store.shouldShowPopup).toBe(false)
    })

    it('does not re-show the general note after a closed targeted note goes away', () => {
      seen({
        version: '1.2.0',
        status: "what's new seen",
        noteIds: ['doc-general', 'doc-targeted'],
      })
      const store = useReleaseStore()
      store.releases = [general]

      expect(store.shouldShowPopup).toBe(false)
    })

    it('closing a targeted note records only its ID, not the version', async () => {
      seen({})
      const store = useReleaseStore()
      store.releases = [targeted, general]

      store.handleWhatsNewSeen('1.2.0')

      expect(useSettingStore().setManyInBackground).toHaveBeenCalledWith({
        'Comfy.Release.SeenNoteIds': ['doc-targeted'],
      })
    })

    it('shows the unseen general note after a closed targeted note goes away', () => {
      seen({ noteIds: ['doc-targeted'] })
      const store = useReleaseStore()
      store.releases = [general]

      expect(store.shouldShowPopup).toBe(true)
    })

    it.for([
      ['missing', undefined],
      ['blank', '  '],
    ] as const)(
      'skips a targeted note with a %s document ID and lets the general note be dismissed',
      async ([, documentId]) => {
        seen({})
        const store = useReleaseStore()
        vi.mocked(useReleaseService().getReleases).mockResolvedValue([
          { ...targeted, document_id: documentId },
          general,
        ])

        await store.fetchReleases()

        expect(store.releases).toEqual([general])
        expect(store.shouldShowPopup).toBe(true)

        store.handleWhatsNewSeen('1.2.0')
        expect(useSettingStore().setManyInBackground).toHaveBeenCalledWith(
          expect.objectContaining({
            'Comfy.Release.SeenNoteIds': ['doc-general'],
          }),
        )
      },
    )

    it('falls back to the version when the API sends no document ID', () => {
      seen({ version: '1.2.0', status: "what's new seen" })
      const store = useReleaseStore()
      store.releases = [mockRelease]

      expect(store.shouldShowPopup).toBe(false)
    })
  })

  describe('popup visibility', () => {
    it('withholds the popup while the first-run tour owns the screen', () => {
      const store = useReleaseStore()
      const systemStatsStore = useSystemStatsStore()
      const settingStore = useSettingStore()
      systemStatsStore.systemStats!.system.comfyui_version = '1.2.0'
      vi.mocked(settingStore.get).mockImplementation((key: string) => {
        if (key === 'Comfy.Notification.ShowVersionUpdates') return true
        return null
      })
      vi.mocked(compare).mockReturnValue(0)

      store.releases = [mockRelease]

      activeTour.value = 'firstRun'
      expect(store.shouldShowPopup).toBe(false)

      activeTour.value = null
      expect(store.shouldShowPopup).toBe(true)
    })

    it('shows the popup during a tour it does not overlap', () => {
      const store = useReleaseStore()
      const systemStatsStore = useSystemStatsStore()
      const settingStore = useSettingStore()
      systemStatsStore.systemStats!.system.comfyui_version = '1.2.0'
      vi.mocked(settingStore.get).mockImplementation((key: string) => {
        if (key === 'Comfy.Notification.ShowVersionUpdates') return true
        return null
      })
      vi.mocked(compare).mockReturnValue(0)

      store.releases = [mockRelease]
      activeTour.value = 'appMode'

      expect(store.shouldShowPopup).toBe(true)
    })

    it('withholds the popup while an onboarding overlay is on screen', () => {
      const store = useReleaseStore()
      const systemStatsStore = useSystemStatsStore()
      const settingStore = useSettingStore()
      systemStatsStore.systemStats!.system.comfyui_version = '1.2.0'
      vi.mocked(settingStore.get).mockImplementation((key: string) => {
        if (key === 'Comfy.Notification.ShowVersionUpdates') return true
        return null
      })
      vi.mocked(compare).mockReturnValue(0)

      store.releases = [mockRelease]

      overlayActive.value = true
      expect(store.shouldShowPopup).toBe(false)

      overlayActive.value = false
      expect(store.shouldShowPopup).toBe(true)
    })
  })

  describe('edge cases', () => {
    it('should handle missing system stats gracefully', async () => {
      const systemStatsStore = useSystemStatsStore()
      const settingStore = useSettingStore()
      systemStatsStore.systemStats = null
      vi.mocked(settingStore.get).mockImplementation((key: string) => {
        if (key === 'Comfy.Notification.ShowVersionUpdates') return false
        return null
      })
      const store = useReleaseStore()

      await store.initialize()

      // Should not fetch system stats when notifications disabled
      expect(systemStatsStore.refetchSystemStats).not.toHaveBeenCalled()
    })

    it('should handle concurrent fetchReleases calls', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      vi.mocked(releaseService.getReleases).mockImplementation(
        () =>
          new Promise((resolve) =>
            setTimeout(() => resolve([mockRelease]), 100),
          ),
      )

      // Start two concurrent calls
      const promise1 = store.fetchReleases()
      const promise2 = store.fetchReleases()

      await Promise.all([promise1, promise2])

      // Should only call API once due to loading check
      expect(releaseService.getReleases).toHaveBeenCalledTimes(1)
    })
  })

  describe('isCloud environment (FE-1237)', () => {
    beforeEach(() => {
      mockData.isCloud = true
      vi.mocked(useAuthStore().getAuthHeader).mockResolvedValue(null)
    })

    it('sends the auth header so the server can target cohorts', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      vi.mocked(useAuthStore().getAuthHeader).mockResolvedValue({
        Authorization: 'Bearer token',
      })
      vi.mocked(releaseService.getReleases).mockResolvedValue([mockRelease])

      await store.initialize()

      expect(releaseService.getReleases).toHaveBeenCalledWith(
        expect.objectContaining({ project: 'cloud' }),
        {
          deployEnvironment: undefined,
          authHeader: { Authorization: 'Bearer token' },
        },
      )
    })

    it('still fetches untargeted release notes when auth fails', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      const cause = new Error('not signed in')
      vi.mocked(useAuthStore().getAuthHeader).mockRejectedValue(cause)
      vi.mocked(releaseService.getReleases).mockResolvedValue([mockRelease])

      await store.initialize()

      expect(releaseService.getReleases).toHaveBeenCalledWith(
        expect.objectContaining({ project: 'cloud' }),
        { deployEnvironment: undefined },
      )
      expect(mockReportError).toHaveBeenCalledWith(
        cause,
        expect.objectContaining({
          errorType: 'release_notes_auth_header_failed',
          surface: 'auth',
          sentryMode: 'once_per_page',
        }),
      )
    })

    describe('when the signed-in user changes', () => {
      const userARelease = { ...mockRelease, id: 10, content: 'For user A' }
      const userBRelease = { ...mockRelease, id: 11, content: 'For user B' }

      beforeEach(() => {
        signIn('user-a')
      })

      it("drops the previous user's notes and refetches on account switch", async () => {
        const store = useReleaseStore()
        const releaseService = useReleaseService()
        vi.mocked(releaseService.getReleases).mockResolvedValueOnce([
          userARelease,
        ])
        await store.initialize()
        expect(store.releases).toEqual([userARelease])

        vi.mocked(releaseService.getReleases).mockResolvedValueOnce([
          userBRelease,
        ])
        signIn('user-b')
        await nextTick()
        expect(store.releases).not.toContainEqual(userARelease)

        await vi.waitFor(() => expect(store.releases).toEqual([userBRelease]))
        expect(releaseService.getReleases).toHaveBeenCalledTimes(2)
      })

      it("clears the previous user's notes on logout", async () => {
        const store = useReleaseStore()
        const releaseService = useReleaseService()
        vi.mocked(releaseService.getReleases).mockResolvedValueOnce([
          userARelease,
        ])
        await store.initialize()

        vi.mocked(releaseService.getReleases).mockResolvedValueOnce([])
        signIn(null)
        await nextTick()

        expect(store.releases).toEqual([])
        await vi.waitFor(() =>
          expect(releaseService.getReleases).toHaveBeenCalledTimes(2),
        )
        expect(store.releases).toEqual([])
      })

      it('discards a response that was requested for the previous user', async () => {
        const store = useReleaseStore()
        const releaseService = useReleaseService()
        let resolveUserA: (value: ReleaseNote[] | null) => void = () => {}
        vi.mocked(releaseService.getReleases)
          .mockReturnValueOnce(
            new Promise((resolve) => {
              resolveUserA = resolve
            }),
          )
          .mockResolvedValueOnce([userBRelease])

        const userAFetch = store.fetchReleases()
        await vi.waitFor(() =>
          expect(releaseService.getReleases).toHaveBeenCalledTimes(1),
        )

        signIn('user-b')
        await nextTick()
        await vi.waitFor(() => expect(store.releases).toEqual([userBRelease]))

        resolveUserA([userARelease])
        await userAFetch

        expect(store.releases).toEqual([userBRelease])
        expect(store.isLoading).toBe(false)
      })

      it('refetches when the token account changes but the session user does not', async () => {
        useCloudWebSessionStore().state = fromPartial({
          phase: 'signed_in',
          session: { user: { id: 'session-user' } },
        })
        expect(useAuthStore().userId).toBe('session-user')
        const store = useReleaseStore()
        const releaseService = useReleaseService()
        vi.mocked(releaseService.getReleases).mockResolvedValueOnce([
          userARelease,
        ])
        await store.initialize()
        expect(store.releases).toEqual([userARelease])

        vi.mocked(releaseService.getReleases).mockResolvedValueOnce([
          userBRelease,
        ])
        signIn('user-b')
        await nextTick()
        expect(store.releases).not.toContainEqual(userARelease)

        await vi.waitFor(() => expect(store.releases).toEqual([userBRelease]))
      })

      it("never shows the previous account's note or error", async () => {
        const store = useReleaseStore()
        const releaseService = useReleaseService()
        let failUserA: () => void = () => {}
        vi.mocked(releaseService.getReleases)
          .mockImplementationOnce(function (this: ServiceThis) {
            return new Promise((resolve) => {
              failUserA = () => {
                this.error.value = 'Failed for user A'
                resolve(null)
              }
            })
          })
          .mockResolvedValueOnce(null)

        const userAFetch = store.fetchReleases()
        await vi.waitFor(() =>
          expect(releaseService.getReleases).toHaveBeenCalledTimes(1),
        )

        signIn('user-b')
        await nextTick()
        failUserA()
        await userAFetch
        await vi.waitFor(() =>
          expect(releaseService.getReleases).toHaveBeenCalledTimes(2),
        )
        await vi.waitFor(() => expect(store.isLoading).toBe(false))

        expect(store.releases).toEqual([])
        expect(store.error).toBeNull()
      })

      it("shows the current account's own error, not the previous one's", async () => {
        const store = useReleaseStore()
        const releaseService = useReleaseService()
        let failUserA: () => void = () => {}
        vi.mocked(releaseService.getReleases)
          .mockImplementationOnce(function (this: ServiceThis) {
            return new Promise((resolve) => {
              failUserA = () => {
                this.error.value = 'Failed for user A'
                resolve(null)
              }
            })
          })
          .mockImplementationOnce(failWith('Failed for user B'))

        const userAFetch = store.fetchReleases()
        await vi.waitFor(() =>
          expect(releaseService.getReleases).toHaveBeenCalledTimes(1),
        )

        signIn('user-b')
        await vi.waitFor(() => expect(store.error).toBe('Failed for user B'))

        failUserA()
        await userAFetch

        expect(store.error).toBe('Failed for user B')
      })

      it('refetches once sign-in completes after the first fetch', async () => {
        signIn(null)
        const store = useReleaseStore()
        const releaseService = useReleaseService()
        vi.mocked(releaseService.getReleases).mockResolvedValue([mockRelease])
        await store.initialize()

        vi.mocked(useAuthStore().getAuthHeader).mockResolvedValue({
          Authorization: 'Bearer token',
        })
        signIn('user-a')
        await nextTick()

        await vi.waitFor(() =>
          expect(releaseService.getReleases).toHaveBeenLastCalledWith(
            expect.objectContaining({ project: 'cloud' }),
            {
              deployEnvironment: undefined,
              authHeader: { Authorization: 'Bearer token' },
            },
          ),
        )
      })
    })

    it('should use comfyui_version, not cloud_version, as the current version', async () => {
      const store = useReleaseStore()
      const releaseService = useReleaseService()
      const systemStatsStore = useSystemStatsStore()
      systemStatsStore.systemStats!.system.comfyui_version = '0.27.1'
      systemStatsStore.systemStats!.system.cloud_version = '0.160.1'
      vi.mocked(releaseService.getReleases).mockResolvedValue([mockRelease])

      await store.initialize()

      expect(releaseService.getReleases).toHaveBeenCalledWith(
        {
          project: 'cloud',
          current_version: '0.27.1',
          form_factor: 'git-windows',
          locale: 'en',
        },
        { deployEnvironment: undefined },
      )
    })
  })

  describe('when NOT running on the legacy desktop build', () => {
    beforeEach(() => {
      mockData.isDesktop = false
    })

    it('shows the red dot when a new version is available', () => {
      const store = useReleaseStore()
      store.releases = [mockRelease]
      vi.mocked(compare).mockReturnValue(1)

      expect(store.shouldShowRedDot).toBe(true)
    })

    it('shows the red dot for a low-attention release', () => {
      const store = useReleaseStore()
      vi.mocked(compare).mockReturnValue(1)

      store.releases = [{ ...mockRelease, attention: 'low' as const }]

      expect(store.shouldShowRedDot).toBe(true)
    })

    it("shows the What's New popup on the latest version", () => {
      const store = useReleaseStore()
      store.releases = [mockRelease]
      const systemStatsStore = useSystemStatsStore()
      systemStatsStore.systemStats!.system.comfyui_version = '1.2.0'

      vi.mocked(compare).mockReturnValue(0)

      expect(store.shouldShowPopup).toBe(true)
    })

    describe('with ShowVersionUpdates turned off', () => {
      beforeEach(() => {
        const settingStore = useSettingStore()
        vi.mocked(settingStore.get).mockImplementation((key: string) => {
          if (key === 'Comfy.Notification.ShowVersionUpdates') return false
          return null
        })
      })

      it('hides the red dot that a new version would otherwise show', () => {
        const store = useReleaseStore()
        store.releases = [mockRelease]
        vi.mocked(compare).mockReturnValue(1)

        expect(store.shouldShowRedDot).toBe(false)
      })

      it('hides the popup that the latest version would otherwise show', () => {
        const store = useReleaseStore()
        store.releases = [mockRelease]
        const systemStatsStore = useSystemStatsStore()
        systemStatsStore.systemStats!.system.comfyui_version = '1.2.0'
        vi.mocked(compare).mockReturnValue(0)

        expect(store.shouldShowPopup).toBe(false)
      })
    })

    describe('when the running version is not semver', () => {
      beforeEach(() => {
        const systemStatsStore = useSystemStatsStore()
        systemStatsStore.systemStats!.system.comfyui_version = 'deadbeef'
        vi.mocked(valid).mockImplementation((v) =>
          v === 'deadbeef' ? null : '1.0.0',
        )
      })

      it('withholds the red dot instead of claiming a permanent update', () => {
        const store = useReleaseStore()
        store.releases = [mockRelease]
        vi.mocked(compare).mockReturnValue(1)

        expect(store.shouldShowRedDot).toBe(false)
      })

      it('withholds the popup instead of showing unreceived release notes', () => {
        const store = useReleaseStore()
        store.releases = [mockRelease]
        vi.mocked(compare).mockReturnValue(1)

        expect(store.shouldShowPopup).toBe(false)
      })

      it('withholds the popup when the versions match as the same hash', () => {
        const store = useReleaseStore()
        store.releases = [{ ...mockRelease, version: 'deadbeef' }]
        vi.mocked(compare).mockReturnValue(0)

        expect(store.shouldShowPopup).toBe(false)
      })
    })

    describe('when the release version is not semver', () => {
      beforeEach(() => {
        vi.mocked(valid).mockImplementation((v) =>
          v === 'nightly' ? null : '1.0.0',
        )
      })

      it('withholds the red dot', () => {
        const store = useReleaseStore()
        store.releases = [{ ...mockRelease, version: 'nightly' }]
        vi.mocked(compare).mockReturnValue(1)

        expect(store.shouldShowRedDot).toBe(false)
      })
    })

    it('withholds the toast, whose Update action has no correct target here', () => {
      const store = useReleaseStore()
      vi.mocked(compare).mockReturnValue(1)

      store.releases = [mockRelease]

      expect(store.shouldShowToast).toBe(false)
    })

    it.for(['high', 'medium'] as const)(
      'withholds the toast for a %s attention release',
      (attention) => {
        const store = useReleaseStore()
        vi.mocked(compare).mockReturnValue(1)

        store.releases = [{ ...mockRelease, attention }]

        expect(store.shouldShowToast).toBe(false)
      },
    )
  })

  describe('telemetry', () => {
    const telemetryOf = () => vi.mocked(useTelemetry())!

    it('reports a visible surface once per release', () => {
      const store = useReleaseStore()
      store.releases = [mockRelease]

      store.reportSurfaceShown('red_dot', mockRelease.version)
      store.reportSurfaceShown('red_dot', mockRelease.version)

      expect(
        telemetryOf().trackVersionUpdateSurfaceShown,
      ).toHaveBeenCalledTimes(1)
      expect(
        telemetryOf().trackVersionUpdateSurfaceShown,
      ).toHaveBeenCalledExactlyOnceWith({
        surface: 'red_dot',
        release_version: mockRelease.version,
        current_version: '1.0.0',
        attention: 'high',
      })
    })

    it('reports each visible surface and release separately', () => {
      const store = useReleaseStore()
      store.releases = [mockRelease]

      store.reportSurfaceShown('red_dot', mockRelease.version)
      store.reportSurfaceShown('release_toast', mockRelease.version)
      store.releases = [{ ...mockRelease, version: '9.9.9' }]
      store.reportSurfaceShown('red_dot', '9.9.9')

      expect(
        telemetryOf().trackVersionUpdateSurfaceShown,
      ).toHaveBeenCalledTimes(3)
    })

    it('reports skipping a release', async () => {
      const store = useReleaseStore()
      store.releases = [mockRelease]
      store.reportSurfaceShown('release_toast', mockRelease.version)

      store.handleSkipRelease(mockRelease.version)

      expect(
        telemetryOf().trackVersionUpdateSurfaceResolved,
      ).toHaveBeenCalledWith({
        surface: 'release_toast',
        release_version: mockRelease.version,
        action: 'skipped',
      })
    })

    it('reports opening the changelog', async () => {
      const store = useReleaseStore()
      store.releases = [mockRelease]
      store.reportSurfaceShown('red_dot', mockRelease.version)

      store.handleShowChangelog(mockRelease.version, 'red_dot')

      expect(
        telemetryOf().trackVersionUpdateSurfaceResolved,
      ).toHaveBeenCalledWith({
        surface: 'red_dot',
        release_version: mockRelease.version,
        action: 'changelog_opened',
      })
    })

    it("reports seeing what's new", async () => {
      const store = useReleaseStore()
      store.releases = [mockRelease]
      store.reportSurfaceShown('whats_new_popup', mockRelease.version)

      store.handleWhatsNewSeen(mockRelease.version)

      expect(
        telemetryOf().trackVersionUpdateSurfaceResolved,
      ).toHaveBeenCalledWith({
        surface: 'whats_new_popup',
        release_version: mockRelease.version,
        action: 'whats_new_seen',
      })
    })

    it('reports a targeted note shown after the general note of the same version', async () => {
      const store = useReleaseStore()
      const general = { ...mockRelease, document_id: 'doc-general' }
      const targeted = {
        ...mockRelease,
        id: 2,
        document_id: 'doc-team',
        targeted: true,
      }
      store.releases = [general]
      store.reportSurfaceShown('whats_new_popup', mockRelease.version)
      store.handleWhatsNewSeen(mockRelease.version)

      store.releases = [targeted, general]
      store.reportSurfaceShown('whats_new_popup', mockRelease.version)
      store.handleWhatsNewSeen(mockRelease.version)

      expect(
        telemetryOf().trackVersionUpdateSurfaceShown,
      ).toHaveBeenCalledTimes(2)
      expect(
        telemetryOf().trackVersionUpdateSurfaceResolved,
      ).toHaveBeenCalledTimes(2)
    })

    it('still reports a note without a document ID once per version', () => {
      const store = useReleaseStore()
      store.releases = [mockRelease]

      store.reportSurfaceShown('whats_new_popup', mockRelease.version)
      store.releases = [{ ...mockRelease, id: 2 }]
      store.reportSurfaceShown('whats_new_popup', mockRelease.version)

      expect(
        telemetryOf().trackVersionUpdateSurfaceShown,
      ).toHaveBeenCalledTimes(1)
    })

    it('reports clicking update', () => {
      const store = useReleaseStore()
      store.releases = [mockRelease]
      store.reportSurfaceShown('release_toast', mockRelease.version)

      store.handleUpdateClicked(mockRelease.version)

      expect(
        telemetryOf().trackVersionUpdateSurfaceResolved,
      ).toHaveBeenCalledWith({
        surface: 'release_toast',
        release_version: mockRelease.version,
        action: 'update_clicked',
      })
    })

    it('withholds a resolution for a surface that was never shown', () => {
      const store = useReleaseStore()
      store.releases = [mockRelease]

      store.handleUpdateClicked(mockRelease.version)

      expect(
        telemetryOf().trackVersionUpdateSurfaceResolved,
      ).not.toHaveBeenCalled()
    })

    it('reports only the first resolution for a shown surface', async () => {
      const store = useReleaseStore()
      store.releases = [mockRelease]
      store.reportSurfaceShown('release_toast', mockRelease.version)

      store.handleUpdateClicked(mockRelease.version)
      store.handleSkipRelease(mockRelease.version)

      expect(
        telemetryOf().trackVersionUpdateSurfaceResolved,
      ).toHaveBeenCalledTimes(1)
    })
  })

  describe('on Cloud', () => {
    beforeEach(() => {
      mockData.isDesktop = false
      mockData.isCloud = true
    })

    it('withholds the red dot, because Cloud is always current', () => {
      const store = useReleaseStore()
      store.releases = [mockRelease]
      vi.mocked(compare).mockReturnValue(1)

      expect(store.shouldShowRedDot).toBe(false)
    })

    it('still shows the popup when its version is not semver', () => {
      vi.mocked(valid).mockReturnValue(null)
      const store = useReleaseStore()
      store.releases = [mockRelease]
      vi.mocked(compare).mockReturnValue(1)

      expect(store.shouldShowPopup).toBe(true)
    })

    it("still shows the What's New popup", () => {
      const store = useReleaseStore()
      store.releases = [mockRelease]
      const systemStatsStore = useSystemStatsStore()
      systemStatsStore.systemStats!.system.comfyui_version = '1.2.0'

      vi.mocked(compare).mockReturnValue(0)

      expect(store.shouldShowPopup).toBe(true)
    })
  })
})
