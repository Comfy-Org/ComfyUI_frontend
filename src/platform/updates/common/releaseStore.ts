import { useTelemetry } from '@comfyorg/telemetry'
import { reportError } from '@comfyorg/telemetry/reportError'
import type {
  VersionUpdateSurface,
  VersionUpdateSurfaceAction,
} from '@comfyorg/telemetry/types'
import { until } from '@vueuse/core'
import { defineStore } from 'pinia'
import { compare, valid } from 'semver'
import { computed, getCurrentScope, ref, watch } from 'vue'

import { useAuthStore } from '@/platform/auth/stores/authStore'
import { isCloud, isDesktop } from '@/platform/distribution/types'
import { useOnboardingOverlayStore } from '@/platform/onboarding/onboardingOverlayStore'
import { useOnboardingTourStore } from '@/platform/onboarding/onboardingTourStore'
import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'
import { useSettingStore } from '@/platform/settings/settingStore'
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
  const systemStatsStore = useSystemStatsStore()
  const settingStore = useSettingStore()
  const onboardingTourStore = useOnboardingTourStore()
  const onboardingOverlayStore = useOnboardingOverlayStore()

  const currentVersion = computed(
    () => systemStatsStore.systemStats?.system.comfyui_version ?? '',
  )

  // Release data from settings
  const locale = computed(() => settingStore.get('Comfy.Locale'))
  const releaseVersion = computed(() =>
    settingStore.get('Comfy.Release.Version'),
  )
  const releaseStatus = computed(() => settingStore.get('Comfy.Release.Status'))
  const releaseTimestamp = computed(() =>
    settingStore.get('Comfy.Release.Timestamp'),
  )
  const showVersionUpdates = computed(() =>
    settingStore.get('Comfy.Notification.ShowVersionUpdates'),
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
    currentVer: string,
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
        currentVersion.value || '0.0.0',
      ) > 0,
  )

  const isLatestVersion = computed(
    () =>
      !!recentRelease.value &&
      compareVersions(
        recentRelease.value.version,
        currentVersion.value || '0.0.0',
      ) === 0,
  )

  const versionsComparable = computed(() =>
    pendingServerFact(
      'BE-27366',
      !!recentRelease.value &&
        !!valid(recentRelease.value.version) &&
        !!valid(currentVersion.value),
    ),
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

  // Dismissed notes are remembered by their CMS document ID, which every
  // locale of a note shares and a republish keeps. A targeted note can share
  // its version with the general note, so it never inherits the general
  // note's dismissal through the version check below. That check remains for
  // untargeted notes, which covers dismissals recorded before document IDs
  // were stored and APIs that do not send them yet.
  function hasSeenWhatsNew(release: ReleaseNote): boolean {
    if (release.document_id && seenNoteIds().includes(release.document_id)) {
      return true
    }
    if (release.targeted) return false
    return (
      releaseStatus.value === "what's new seen" &&
      releaseVersion.value === release.version
    )
  }

  // Bounded so the setting cannot grow without limit; the oldest entries are
  // dropped first, and only notes still being served can matter.
  const MAX_SEEN_NOTE_IDS = 20

  function seenNoteIds(): string[] {
    const stored: unknown = settingStore.get('Comfy.Release.SeenNoteIds')
    // A stored value can predate this setting or come back malformed.
    return Array.isArray(stored)
      ? stored.filter((id): id is string => typeof id === 'string')
      : []
  }

  function rememberSeenNote(documentId: string): string[] {
    return [
      ...seenNoteIds().filter((id) => id !== documentId),
      documentId,
    ].slice(-MAX_SEEN_NOTE_IDS)
  }

  const shownSurfaces = new Set<string>()
  const resolvedSurfaces = new Set<string>()

  function noteKey(version: string): string {
    const release = recentRelease.value
    const documentId =
      release?.version === version ? release.document_id?.trim() : undefined
    return documentId ? `${version}:${documentId}` : version
  }

  function surfaceKey(surface: VersionUpdateSurface, note: string): string {
    return `${surface}:${note}`
  }

  function reportSurfaceShown(
    surface: VersionUpdateSurface,
    version: string,
  ): void {
    const release = recentRelease.value
    if (release?.version !== version) return
    const key = surfaceKey(surface, noteKey(version))
    if (shownSurfaces.has(key)) return
    const telemetry = useTelemetry()
    if (!telemetry) return
    shownSurfaces.add(key)
    telemetry.trackVersionUpdateSurfaceShown({
      surface,
      release_version: version,
      current_version: currentVersion.value,
      attention: release.attention,
    })
  }

  function reportSurfaceResolved(
    surface: VersionUpdateSurface,
    version: string,
    action: VersionUpdateSurfaceAction,
    note: string = noteKey(version),
  ): void {
    const key = surfaceKey(surface, note)
    if (!shownSurfaces.has(key) || resolvedSurfaces.has(key)) return
    const telemetry = useTelemetry()
    if (!telemetry) return
    resolvedSurfaces.add(key)
    telemetry.trackVersionUpdateSurfaceResolved({
      surface,
      release_version: version,
      action,
    })
  }

  function handleUpdateClicked(version: string): void {
    if (version !== recentRelease.value?.version) return
    reportSurfaceResolved('release_toast', version, 'update_clicked')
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
      'Comfy.Release.Timestamp': Date.now(),
    })
    reportSurfaceResolved('release_toast', version, 'skipped')
  }

  async function handleShowChangelog(
    version: string,
    surface: 'red_dot' | 'release_toast',
  ): Promise<void> {
    if (version !== recentRelease.value?.version) {
      return
    }

    await settingStore.setMany({
      'Comfy.Release.Version': version,
      'Comfy.Release.Status': 'changelog seen',
      'Comfy.Release.Timestamp': Date.now(),
    })
    reportSurfaceResolved(surface, version, 'changelog_opened')
  }

  async function handleWhatsNewSeen(version: string): Promise<void> {
    const release = recentRelease.value
    if (!release || version !== release.version) {
      return
    }

    const documentId = release.document_id
    const note = noteKey(version)
    // Closing a targeted note records only its ID. Writing the version as
    // seen would also hide the general note of that version, which the
    // person has not seen.
    const markVersionSeen = !(release.targeted && documentId)
    await settingStore.setMany({
      ...(markVersionSeen
        ? {
            'Comfy.Release.Version': version,
            'Comfy.Release.Status': "what's new seen",
            'Comfy.Release.Timestamp': Date.now(),
          }
        : {}),
      ...(documentId
        ? { 'Comfy.Release.SeenNoteIds': rememberSeenNote(documentId) }
        : {}),
    })
    reportSurfaceResolved('whats_new_popup', version, 'whats_new_seen', note)
  }

  // Bumped when the signed-in Cloud user changes, so a response fetched for
  // the previous user is discarded instead of shown to the next one.
  let fetchGeneration = 0
  const storeScope = getCurrentScope()
  let watchingSignedInUser = false

  // Release notes on Cloud can be targeted to the signed-in user, so a
  // logout or account switch must not keep showing the previous user's notes.
  // The request token comes from the Firebase account, which can change while
  // the web session still reports the previous user, so both are watched.
  // Armed on the first Cloud fetch rather than at store creation, so merely
  // creating this store never instantiates the auth store.
  function watchSignedInUser(authStore: ReturnType<typeof useAuthStore>) {
    if (watchingSignedInUser) return
    watchingSignedInUser = true
    const start = () =>
      watch(
        () =>
          JSON.stringify([
            authStore.userId ?? null,
            authStore.currentUser?.uid ?? null,
          ]),
        (next, prev) => {
          if (next === prev) return
          fetchGeneration++
          releases.value = []
          error.value = null
          isLoading.value = false
          void fetchReleases()
        },
      )
    if (storeScope) storeScope.run(start)
    else start()
  }

  async function cohortTargetingAuthHeader() {
    if (!isCloud) return null
    const authStore = useAuthStore()
    watchSignedInUser(authStore)
    return authStore.getAuthHeader().catch((cause: unknown) => {
      reportError(cause, {
        errorType: 'release_notes_auth_header_failed',
        surface: 'auth',
        level: 'warning',
        sentryMode: 'once_per_page',
      })
      return null
    })
  }

  function shouldSkipFetch(): boolean {
    if (isLoading.value) return true
    if (!isCloud && !showVersionUpdates.value) return true
    // Skip fetching if API nodes are disabled via argv
    return !!systemStatsStore.systemStats?.system.argv?.includes(
      '--disable-api-nodes',
    )
  }

  interface ReleaseFetchResult {
    fetched: ReleaseNote[] | null
    error: string | null
  }

  async function requestReleases(): Promise<ReleaseFetchResult> {
    // Ensure system stats are loaded
    if (!systemStatsStore.systemStats) {
      await until(systemStatsStore.isInitialized)
    }

    const authHeader = await cohortTargetingAuthHeader()

    // Each request gets its own service so its error cannot be overwritten by
    // a request made for another account.
    const releaseService = useReleaseService()
    const fetched = await releaseService.getReleases(
      {
        project: isCloud ? 'cloud' : 'comfyui',
        current_version: currentVersion.value,
        form_factor: systemStatsStore.getFormFactor(),
        locale: stringToLocale(locale.value),
      },
      {
        deployEnvironment:
          systemStatsStore.systemStats?.system.deploy_environment,
        ...(authHeader && { authHeader }),
      },
    )
    return { fetched, error: fetched ? null : releaseService.error.value }
  }

  // A targeted note without a document ID could never be remembered as
  // closed, so it is dropped and the general note shows instead.
  function isDismissible(release: ReleaseNote): boolean {
    return !release.targeted || !!release.document_id?.trim()
  }

  function applyFetchedReleases({
    fetched,
    error: fetchError,
  }: ReleaseFetchResult) {
    if (fetched) {
      releases.value = fetched.filter(isDismissible)
    } else if (fetchError) {
      error.value = fetchError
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
      const result = await requestReleases()
      if (isCurrent()) applyFetchedReleases(result)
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
    reportSurfaceShown,
    handleSkipRelease,
    handleShowChangelog,
    handleWhatsNewSeen,
    handleUpdateClicked,
    fetchReleases,
    initialize,
  }
})
