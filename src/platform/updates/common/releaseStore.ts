import { until } from '@vueuse/core'
import { defineStore } from 'pinia'
import { compare, valid } from 'semver'
import { computed, getCurrentScope, ref, watch } from 'vue'

import { isCloud, isDesktop } from '@/platform/distribution/types'
import { useOnboardingOverlayStore } from '@/platform/onboarding/onboardingOverlayStore'
import { useOnboardingTourStore } from '@/platform/onboarding/onboardingTourStore'
import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useAuthStore } from '@/stores/authStore'
import { useSystemStatsStore } from '@/stores/systemStatsStore'
import { stringToLocale } from '@/utils/formatUtil'

import { useReleaseService } from './releaseService'
import type { ReleaseNote } from './releaseService'

// Store for managing release notes
export const useReleaseStore = defineStore('release', () => {
  // State
  const releases = ref<ReleaseNote[]>([])
  const isLoading = ref(false)
  const error = ref<string | null>(null)

  // Services
  const releaseService = useReleaseService()
  const systemStatsStore = useSystemStatsStore()
  const settingStore = useSettingStore()
  const onboardingTourStore = useOnboardingTourStore()
  const onboardingOverlayStore = useOnboardingOverlayStore()

  const currentVersion = computed(
    () => systemStatsStore.systemStats?.system.comfyui_version ?? ''
  )

  // Release data from settings
  const locale = computed(() => settingStore.get('Comfy.Locale'))
  const releaseVersion = computed(() =>
    settingStore.get('Comfy.Release.Version')
  )
  const releaseStatus = computed(() => settingStore.get('Comfy.Release.Status'))
  const releaseTimestamp = computed(() =>
    settingStore.get('Comfy.Release.Timestamp')
  )
  const showVersionUpdates = computed(() =>
    settingStore.get('Comfy.Notification.ShowVersionUpdates')
  )

  // Most recent release
  const recentRelease = computed(() => {
    return releases.value.at(0) ?? null
  })

  // 3 most recent releases
  const recentReleases = computed(() => {
    return releases.value.slice(0, 3)
  })

  // Helper constants
  const THREE_DAYS_MS = 3 * 24 * 60 * 60 * 1000 // 3 days

  const compareVersions = (
    releaseVersion: string,
    currentVer: string
  ): number => {
    if (valid(releaseVersion) && valid(currentVer)) {
      return compare(releaseVersion, currentVer)
    }
    // Non-semver (e.g. git hash): assume different = newer
    return releaseVersion === currentVer ? 0 : 1
  }

  // New version available?
  const isNewVersionAvailable = computed(
    () =>
      !!recentRelease.value &&
      compareVersions(
        recentRelease.value.version,
        currentVersion.value || '0.0.0'
      ) > 0
  )

  const isLatestVersion = computed(
    () =>
      !!recentRelease.value &&
      compareVersions(
        recentRelease.value.version,
        currentVersion.value || '0.0.0'
      ) === 0
  )

  const versionsComparable = computed(() =>
    pendingServerFact(
      'BE-27366',
      !!recentRelease.value &&
        !!valid(recentRelease.value.version) &&
        !!valid(currentVersion.value)
    )
  )

  const hasMediumOrHighAttention = computed(() => {
    const attention = recentRelease.value?.attention
    return attention === 'medium' || attention === 'high'
  })

  // Show toast if needed
  const shouldShowToast = computed(() => {
    if (!isDesktop || isCloud) {
      return false
    }

    if (!showVersionUpdates.value) {
      return false
    }

    if (!isNewVersionAvailable.value) {
      return false
    }

    if (!hasMediumOrHighAttention.value) {
      return false
    }

    if (
      releaseVersion.value === recentRelease.value?.version &&
      ['skipped', 'changelog seen'].includes(releaseStatus.value)
    ) {
      return false
    }

    return true
  })

  const shouldShowRedDot = computed(() => {
    if (isCloud) {
      return false
    }

    if (!versionsComparable.value) {
      return false
    }

    if (!showVersionUpdates.value) {
      return false
    }

    if (!isNewVersionAvailable.value) {
      return false
    }

    const release = recentRelease.value
    if (!release) return false
    const { version } = release

    if (
      releaseVersion.value === version &&
      releaseStatus.value === 'changelog seen'
    ) {
      return false
    }

    if (hasMediumOrHighAttention.value) {
      return true
    }

    if (
      releaseVersion.value === version &&
      releaseStatus.value === 'skipped' &&
      releaseTimestamp.value &&
      Date.now() - releaseTimestamp.value >= THREE_DAYS_MS
    ) {
      return false
    }

    return true
  })

  const shouldShowPopup = computed(() => {
    if (onboardingTourStore.activeTour === 'firstRun') {
      return false
    }

    if (onboardingOverlayStore.active) {
      return false
    }

    if (!showVersionUpdates.value) {
      return false
    }

    if (!recentRelease.value) {
      return false
    }

    const skipVersionCheck = isCloud && !valid(currentVersion.value)
    if (
      !skipVersionCheck &&
      (!versionsComparable.value || !isLatestVersion.value)
    ) {
      return false
    }

    return !hasSeenWhatsNew(recentRelease.value)
  })

  // A targeted note can share its version with the general note, so "seen"
  // is tracked by note ID. Users who dismissed a note before the ID was
  // recorded (NoteId 0) fall back to the version check.
  function hasSeenWhatsNew(release: ReleaseNote): boolean {
    if (releaseStatus.value !== "what's new seen") return false
    const seenNoteId = settingStore.get('Comfy.Release.NoteId')
    return seenNoteId
      ? seenNoteId === release.id
      : releaseVersion.value === release.version
  }

  async function handleSkipRelease(version: string): Promise<void> {
    if (
      version !== recentRelease.value?.version ||
      releaseStatus.value === 'changelog seen'
    ) {
      return
    }

    await settingStore.setMany({
      'Comfy.Release.Version': version,
      'Comfy.Release.Status': 'skipped',
      'Comfy.Release.Timestamp': Date.now()
    })
  }

  async function handleShowChangelog(version: string): Promise<void> {
    if (version !== recentRelease.value?.version) {
      return
    }

    await settingStore.setMany({
      'Comfy.Release.Version': version,
      'Comfy.Release.Status': 'changelog seen',
      'Comfy.Release.Timestamp': Date.now()
    })
  }

  async function handleWhatsNewSeen(version: string): Promise<void> {
    const release = recentRelease.value
    if (!release || version !== release.version) {
      return
    }

    await settingStore.setMany({
      'Comfy.Release.Version': version,
      'Comfy.Release.Status': "what's new seen",
      'Comfy.Release.Timestamp': Date.now(),
      'Comfy.Release.NoteId': release.id
    })
  }

  // Bumped when the signed-in Cloud user changes, so a response fetched for
  // the previous user is discarded instead of shown to the next one.
  let fetchGeneration = 0
  const storeScope = getCurrentScope()
  let watchingSignedInUser = false

  // Release notes on Cloud can be targeted to the signed-in user, so a
  // logout or account switch must not keep showing the previous user's notes.
  // Armed on the first Cloud fetch rather than at store creation, so merely
  // creating this store never instantiates the auth store.
  function watchSignedInUser(authStore: ReturnType<typeof useAuthStore>) {
    if (watchingSignedInUser) return
    watchingSignedInUser = true
    const start = () =>
      watch(
        () => authStore.userId,
        (next, prev) => {
          if (next === prev) return
          fetchGeneration++
          releases.value = []
          error.value = null
          isLoading.value = false
          void fetchReleases()
        }
      )
    if (storeScope) storeScope.run(start)
    else start()
  }

  async function cohortTargetingAuthHeader() {
    if (!isCloud) return null
    const authStore = useAuthStore()
    watchSignedInUser(authStore)
    return authStore.getAuthHeader().catch(() => null)
  }

  function shouldSkipFetch(): boolean {
    if (isLoading.value) return true
    if (!isCloud && !showVersionUpdates.value) return true
    // Skip fetching if API nodes are disabled via argv
    return !!systemStatsStore.systemStats?.system.argv?.includes(
      '--disable-api-nodes'
    )
  }

  async function requestReleases(): Promise<ReleaseNote[] | null> {
    // Ensure system stats are loaded
    if (!systemStatsStore.systemStats) {
      await until(systemStatsStore.isInitialized)
    }

    const authHeader = await cohortTargetingAuthHeader()

    return releaseService.getReleases(
      {
        project: isCloud ? 'cloud' : 'comfyui',
        current_version: currentVersion.value,
        form_factor: systemStatsStore.getFormFactor(),
        locale: stringToLocale(locale.value)
      },
      {
        deployEnvironment:
          systemStatsStore.systemStats?.system.deploy_environment,
        ...(authHeader && { authHeader })
      }
    )
  }

  function applyFetchedReleases(fetchedReleases: ReleaseNote[] | null) {
    if (fetchedReleases !== null) {
      releases.value = fetchedReleases
    } else if (releaseService.error.value) {
      error.value = releaseService.error.value
    }
  }

  // Fetch releases from API
  async function fetchReleases(): Promise<void> {
    if (shouldSkipFetch()) return

    const generation = fetchGeneration
    const isCurrent = () => generation === fetchGeneration
    isLoading.value = true
    error.value = null

    try {
      const fetchedReleases = await requestReleases()
      if (isCurrent()) applyFetchedReleases(fetchedReleases)
    } catch (err) {
      if (isCurrent()) {
        error.value =
          err instanceof Error ? err.message : 'Unknown error occurred'
      }
    } finally {
      if (isCurrent()) isLoading.value = false
    }
  }

  // Initialize store
  async function initialize(): Promise<void> {
    await fetchReleases()
  }

  return {
    releases,
    isLoading,
    error,
    recentRelease,
    recentReleases,
    shouldShowToast,
    shouldShowRedDot,
    shouldShowPopup,
    shouldShowUpdateButton: isNewVersionAvailable,
    handleSkipRelease,
    handleShowChangelog,
    handleWhatsNewSeen,
    fetchReleases,
    initialize
  }
})
