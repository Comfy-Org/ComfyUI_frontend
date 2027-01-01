import { reportError } from '@comfyorg/telemetry/reportError'
import type {
  BuilderExitReason,
  CustomDeploymentEntry,
  CustomDeploymentFailedStep,
} from '@comfyorg/telemetry/types'
import { isPlainObject } from 'es-toolkit'
import { defineStore } from 'pinia'
import { computed, getCurrentScope, ref, shallowRef, watch } from 'vue'
import type { ComputedRef } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { i18n, t } from '@/i18n'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import {
  showCreditReceived,
  showDeployPayment,
} from '@/platform/billing/composables/starterRunPayment'
import { readOffer } from '@/platform/billing/composables/useStarterCredit'
import { isCloud } from '@/platform/distribution/types'
import { skipLeavePromptOnce } from '@/platform/workflow/management/leavePrompt'
import { DEPLOYMENT_LISTING_BACKSTOP_MS } from '@/platform/workspace/api/deploymentListingTimeouts'
import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import { deploymentStatusTone } from '@/platform/workspace/composables/useDeploymentLabels'
import { switchToDeployment } from '@/platform/workspace/composables/useDeploymentSwitchGuard'
import { confirmUnsavedWorkBeforeSwitch } from '@/platform/workspace/confirmUnsavedWorkBeforeSwitch'
import { reloadForDeploymentSwitch } from '@/platform/workspace/deploymentSwitchReload'
import {
  trackDeploymentCreateClicked,
  trackDeploymentDialogOpened,
  trackBuilderExit,
  trackBuildFailed,
  trackDeploymentSwitchClicked,
} from '@/platform/workspace/platformFrame/customDeploymentTelemetry'
import { connectPlatformFrame } from '@/platform/workspace/platformFrame/platformFrameBridge'
import {
  advanceBuild,
  followingListed,
  forgetBuild,
  forgetForBrowser,
  holdsFrame,
  isAbout,
  isInFlight,
  isListedInFlight,
  isOwnedBy,
  isReadyNewsFor,
  isStale,
  isSupersededUpdate,
  keepBuild,
  keepForBrowser,
  keepResolvedForBrowser,
  keepStartOf,
  keepParked,
  listedBuildStage,
  listedReleaseKey,
  listedCreatedAt,
  keepStartedHere,
  keepTold,
  readBrowserBuilds,
  readKeptBuild,
  readParked,
  readStartedHere,
  readTold,
  startFollowing,
} from '@/platform/workspace/platformFrame/platformFrameBuild'
import type {
  BuildOwner,
  FollowedBuild,
} from '@/platform/workspace/platformFrame/platformFrameBuild'
import {
  dropBuildModels,
  finishBuildModels,
  forgetBuildModels,
  reflectInBuildModels,
  showBuildModels,
} from '@/platform/workspace/platformFrame/platformFrameBuildModels'
import type {
  FrameMessage,
  HandedWorkflow,
} from '@/platform/workspace/platformFrame/platformFrameMessages'
import {
  noticeBuildFailed,
  noticeBuildReady,
  noticeBuildStarted,
} from '@/platform/workspace/platformFrame/platformFrameNotices'
import {
  platformFrameOrigin,
  platformFrameUrl,
  platformVersionPageUrl,
} from '@/platform/workspace/platformFrame/platformFrameUrl'
import type { PlatformFrameRequest } from '@/platform/workspace/platformFrame/platformFrameUrl'
import { captureOpenWorkflow } from '@/platform/workspace/platformWorkflowHandoff'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { useDeploymentStartStore } from '@/platform/workspace/stores/deploymentStartStore'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'
import { createToastId } from '@/types/toastId'
import type { ToastId } from '@/types/toastId'
import { createUuidv4 } from '@/utils/uuid'

export const PLATFORM_FRAME_UNANSWERED_MS = 10_000

export const PLATFORM_FRAME_SIGN_IN_RETRY_MS = 2_000

export const PLATFORM_FRAME_RESUME_CHECK_MS = 30_000

export const PLATFORM_FRAME_FINISH_GRACE_MS = 30 * 60_000

export const PLATFORM_FRAME_SANDBOX =
  'allow-scripts allow-same-origin allow-forms allow-popups allow-popups-to-escape-sandbox'

interface ParkedBuild {
  build: FollowedBuild
  notice: ToastId
}

interface PlatformFrameSession {
  id: number
  request: PlatformFrameRequest
  url: string
  locale: string
  platformOrigin: string
  nonce: string
  workflow: HandedWorkflow | null
  owner: BuildOwner
  entry?: CustomDeploymentEntry
  shownStep?: 'models'
}

function workflowRequest(
  request: PlatformFrameRequest,
): Pick<PlatformFrameSession, 'request' | 'workflow'> {
  if (!request.handsOverWorkflow) return { request, workflow: null }
  const workflow = captureOpenWorkflow()
  if (request.step !== 'new' || request.startAtNodes)
    return { request, workflow }
  const graph = workflow?.workflow
  const empty =
    isPlainObject(graph) &&
    Array.isArray(graph.nodes) &&
    graph.nodes.length === 0
  return {
    request: {
      ...request,
      canvas: empty ? 'empty' : 'workflow',
      handsOverWorkflow: !empty,
    },
    workflow: empty ? null : workflow,
  }
}

export const usePlatformFrameStore = defineStore('platformFrame', () => {
  const session = shallowRef<PlatformFrameSession | null>(null)
  const isUnanswered = ref(false)
  const build = shallowRef<FollowedBuild | null>(null)
  const contentHeight = ref<number | null>(null)
  const isLimitShown = ref(false)
  const isSignedOut = ref(false)
  const isHidden = ref(false)
  const isShown = computed(() => session.value !== null && !isHidden.value)
  const buildSessionId = ref<number | null>(null)
  const followsBuild = computed(
    () =>
      build.value !== null &&
      session.value !== null &&
      session.value.id === buildSessionId.value,
  )
  let buildNotice: ToastId | undefined
  let parked: ParkedBuild[] = []
  const toldReleases = new Set<string>(readTold())
  const startedHere = new Set<string>(readStartedHere())
  const settledReleases = new Set<string>()
  const trackedFailures = new Set<string>()
  const missingFromListing = new Map<string, readonly WorkspaceDeployment[]>()
  const parkedBuilds = shallowRef<FollowedBuild[]>([])
  const ownedNotices = new Set<ToastId>()
  let sessions = 0
  let exitedNonce: string | undefined
  let builderState: Extract<FrameMessage, { type: 'builder-state' }> | undefined
  let stopBridge: (() => void) | undefined
  let unansweredTimer: ReturnType<typeof setTimeout> | undefined
  let retryTimer: ReturnType<typeof setTimeout> | undefined
  let retriedSignIn = false
  let resumeCheck: ReturnType<typeof setInterval> | undefined
  let finishGrace: ReturnType<typeof setTimeout> | undefined

  const scope = getCurrentScope()
  let identity: ComputedRef<string | null> | undefined
  const workspaceId = computed(
    () => useTeamWorkspaceStore().activeWorkspaceId ?? null,
  )

  function watchIdentity(): ComputedRef<string | null> {
    const { resolvedUserInfo } = useCurrentUser()
    const signedIn = computed(() => resolvedUserInfo.value?.id ?? null)
    watch([signedIn, workspaceId], dropForAnotherOwner, { flush: 'sync' })
    return signedIn
  }

  function accountId(): string | null {
    identity ??= scope?.run(watchIdentity) ?? watchIdentity()
    return identity.value
  }

  function currentOwner(): BuildOwner {
    return { accountId: accountId(), workspaceId: workspaceId.value }
  }

  function isStillOwner(owner: BuildOwner): boolean {
    return (
      owner.accountId === accountId() && owner.workspaceId === workspaceId.value
    )
  }

  function isAvailable(): boolean {
    return (
      isCloud &&
      useFeatureFlags().flags.customDeploymentsEditorEnabled &&
      platformFrameOrigin() !== null
    )
  }

  function stopWaiting() {
    clearTimeout(unansweredTimer)
    unansweredTimer = undefined
  }

  function waitForAnswer() {
    stopWaiting()
    unansweredTimer = setTimeout(() => {
      isUnanswered.value = true
    }, PLATFORM_FRAME_UNANSWERED_MS)
  }

  function cancelRetry() {
    clearTimeout(retryTimer)
    retryTimer = undefined
  }

  function cancelFinishGrace() {
    clearTimeout(finishGrace)
    finishGrace = undefined
  }

  function close() {
    stopBridge?.()
    stopBridge = undefined
    stopWaiting()
    cancelRetry()
    cancelFinishGrace()
    stopResumeCheck()
    isUnanswered.value = false
    session.value = null
    contentHeight.value = null
    isLimitShown.value = false
    isSignedOut.value = false
    dropBuildModels(build.value)
    build.value = null
    buildSessionId.value = null
    parked = []
    parkedBuilds.value = []
    isHidden.value = false
  }

  function setParked(next: ParkedBuild[]) {
    parked = next
    parkedBuilds.value = next.map((entry) => entry.build)
    keepParked(next.map((entry) => entry.build))
  }

  function takeParked(entry = parked.at(-1)) {
    if (!entry) return null
    setParked(parked.filter((other) => other !== entry))
    cancelFinishGrace()
    build.value = entry.build
    buildSessionId.value = null
    buildNotice = entry.notice
    keepBuild(entry.build)
    return entry.build
  }

  function runningEntry(): ParkedBuild | null {
    const current = build.value
    if (!current || !isInFlight(current) || buildNotice === undefined)
      return null
    return { build: current, notice: buildNotice }
  }

  function closeThenFollowParked() {
    const waiting = parked
    close()
    setParked(waiting)
    const origin = platformFrameOrigin()
    const restored = takeParked()
    if (!restored || origin === null) return
    mountFollow(restored, origin)
    isHidden.value = true
    checkWhileQuiet()
  }

  function reveal() {
    if (session.value) isHidden.value = false
  }

  function reportBuilderExit(reason: BuilderExitReason) {
    const current = session.value
    if (
      !current?.entry ||
      !current.request.canvas ||
      exitedNonce === current.nonce
    )
      return
    exitedNonce = current.nonce
    trackBuilderExit(
      current.entry,
      current.owner.workspaceId,
      reason,
      builderState,
    )
  }

  function dismiss() {
    if (!holdsFrame(build.value)) closeThenFollowParked()
    else if (followsBuild.value) isHidden.value = true
    else followBuildAgain()
  }

  function detach() {
    stopBridge?.()
    stopBridge = undefined
    stopWaiting()
    cancelRetry()
  }

  function mountFollow(current: FollowedBuild, origin: string) {
    mount(
      {
        step: 'follow',
        releaseId: current.releaseId,
        version: current.version,
      },
      origin,
      { accountId: current.accountId, workspaceId: current.workspaceId },
    )
    buildSessionId.value = session.value?.id ?? null
  }

  function followBuildAgain() {
    const current = build.value
    const origin = platformFrameOrigin()
    if (!current || !isInFlight(current) || origin === null) {
      closeThenFollowParked()
      return
    }
    detach()
    mountFollow(current, origin)
    isHidden.value = true
  }

  function showBuild(current: FollowedBuild, origin: string) {
    const isInEditorLanguage =
      session.value?.locale === i18n.global.locale.value
    if (!followsBuild.value || !isInEditorLanguage) {
      detach()
      mountFollow(current, origin)
    }
    reveal()
  }

  function showParked(asked: ParkedBuild, origin: string) {
    const running = runningEntry()
    const shown = takeParked(asked)
    if (!shown) return
    if (running) setParked([...parked, running])
    showBuild(shown, origin)
    checkWhileQuiet()
  }

  function isForBuild(request: PlatformFrameRequest, current: FollowedBuild) {
    if (request.step === 'follow') return true
    const deploymentId = request.deploymentId
    if (!deploymentId) return false
    if (current.deploymentId) return deploymentId === current.deploymentId
    return useDeploymentPickStore().deployments.some(
      (deployment) =>
        deployment.deployment_id === deploymentId &&
        deployment.release_id === current.releaseId,
    )
  }

  function openBesideBuild(
    request: PlatformFrameRequest,
    origin: string,
    entry: CustomDeploymentEntry,
  ) {
    detach()
    const owner = currentOwner()
    mount(request, origin, owner, entry)
    isHidden.value = false
    if (isInFlight(build.value)) checkWhileQuiet()
    trackDeploymentDialogOpened(entry, request, owner.workspaceId)
  }

  function mount(
    request: PlatformFrameRequest,
    origin: string,
    owner: BuildOwner,
    entry?: CustomDeploymentEntry,
  ) {
    builderState = undefined
    const { request: target, workflow } = workflowRequest(request)
    session.value = {
      id: ++sessions,
      entry,
      request: target,
      url: platformFrameUrl(target, owner.workspaceId),
      locale: i18n.global.locale.value,
      platformOrigin: origin,
      nonce: createUuidv4(),
      workflow,
      owner,
    }
    contentHeight.value = null
    isLimitShown.value = false
    isUnanswered.value = false
    isSignedOut.value = false
    retriedSignIn = false
    waitForAnswer()
  }

  function open(
    request: PlatformFrameRequest,
    entry: CustomDeploymentEntry,
  ): boolean {
    const origin = platformFrameOrigin()
    if (!isAvailable() || origin === null) return false
    const asked = parked.find(
      (waiting) =>
        !isStale(waiting.build) &&
        isForBuild(request, waiting.build) &&
        isOwnedBy(waiting.build, currentOwner()),
    )
    if (asked) {
      showParked(asked, origin)
      return true
    }
    if (!isInFlight(build.value)) takeParked()
    const current = build.value
    if (current && isInFlight(current) && isOwnedBy(current, currentOwner())) {
      if (isForBuild(request, current) && !isStale(current))
        showBuild(current, origin)
      else openBesideBuild(request, origin, entry)
      return true
    }
    close()
    const owner = currentOwner()
    mount(request, origin, owner, entry)
    trackDeploymentDialogOpened(entry, request, owner.workspaceId)
    return true
  }

  function ownNotice(): ToastId {
    const id = createToastId()
    ownedNotices.add(id)
    return id
  }

  function nextBuildNotice(): ToastId {
    const kept = new Set(useToast().toasts.map((toast) => toast.id))
    for (const entry of parked) kept.add(entry.notice)
    for (const id of ownedNotices) if (!kept.has(id)) ownedNotices.delete(id)
    buildNotice = ownNotice()
    return buildNotice
  }

  function dropForAnotherOwner() {
    const toast = useToast()
    for (const id of ownedNotices) toast.dismiss(id)
    ownedNotices.clear()
    buildNotice = undefined
    parked = []
    parkedBuilds.value = []
    forgetBuildModels()
    if (!session.value) return
    forgetBuild()
    keepParked([])
    close()
  }

  function stopResumeCheck() {
    clearInterval(resumeCheck)
    resumeCheck = undefined
  }

  function listedWithTone(current: FollowedBuild, tone: 'ready' | 'failed') {
    return useDeploymentPickStore().deployments.find(
      (deployment) =>
        deployment.release_id === current.releaseId &&
        deploymentStatusTone(deployment.status) === tone &&
        (current.deploymentId
          ? deployment.deployment_id === current.deploymentId
          : current.kind === 'new' && !current.adopted),
    )
  }

  function landedDeployment(current: FollowedBuild) {
    return listedWithTone(current, 'ready')
  }

  function failedDeployment(current: FollowedBuild) {
    if (!current.deploymentId) return undefined
    return listedWithTone(current, 'failed')
  }

  function tellFailed(
    failed: FollowedBuild,
    id: ToastId,
    failure: { failed: 'build-failed' | 'deploy-failed'; reason: string },
    viewDetails: () => void,
    step: CustomDeploymentFailedStep,
  ) {
    const failureKey = `${failed.buildId}/${failed.releaseId}`
    if (
      !failed.adopted &&
      !trackedFailures.has(failureKey) &&
      trackBuildFailed(failed, step)
    )
      trackedFailures.add(failureKey)
    noticeBuildFailed(failed, id, failure, viewDetails)
  }

  function tellListedFailure(failed: FollowedBuild, id: ToastId) {
    markTold(failed)
    const message = {
      type: 'deploy-failed' as const,
      deploymentId: failed.deploymentId,
      releaseId: failed.releaseId,
      reason: '',
    }
    reportFailure(failed, message)
    reflectInBuildModels(failed, message)
    tellFailed(
      failed,
      id,
      { failed: message.type, reason: message.reason },
      viewDetails(failed, 'deployments'),
      failed.stage === 'deploying' ? 'deploy' : 'unknown',
    )
  }

  function tellStale(stale: FollowedBuild, id: ToastId) {
    markTold(stale)
    reflectInBuildModels(stale, {
      type: 'build-failed',
      releaseId: stale.releaseId,
      reason: '',
    })
    noticeBuildFailed(
      stale,
      id,
      { failed: 'build-failed', reason: '' },
      viewDetails(stale),
    )
  }

  function isMissingFromTwoListings(
    deploymentId: string,
    deployments: readonly WorkspaceDeployment[],
  ): boolean {
    const firstMissing = missingFromListing.get(deploymentId)
    if (firstMissing === undefined) {
      missingFromListing.set(deploymentId, deployments)
      return false
    }
    return firstMissing !== deployments
  }

  function isAbandoned(followed: FollowedBuild): boolean {
    if (!followed.adopted || !followed.deploymentId) return false
    const pickStore = useDeploymentPickStore()
    const { state } = pickStore
    if (!('buildsVisible' in state) || !state.buildsVisible) return false
    const listed = pickStore.deployments.find(
      (deployment) => deployment.deployment_id === followed.deploymentId,
    )
    if (!listed)
      return isMissingFromTwoListings(followed.deploymentId, state.deployments)
    missingFromListing.delete(followed.deploymentId)
    if (followed.kind === 'update') return isSupersededUpdate(followed, listed)
    return (
      listed.status === 'stopped' || listed.release_id !== followed.releaseId
    )
  }

  function isSettledByListing(waiting: ParkedBuild): boolean {
    if (isAbandoned(waiting.build)) {
      markTold(waiting.build)
      dropBuildModels(waiting.build)
      return true
    }
    const landed = landedDeployment(waiting.build)
    if (landed) {
      finishBuildModels(waiting.build)
      tellReady(
        { ...waiting.build, deploymentId: landed.deployment_id },
        waiting.notice,
      )
      return true
    }
    if (failedDeployment(waiting.build)) {
      tellListedFailure(waiting.build, waiting.notice)
      return true
    }
    if (!isStale(waiting.build)) return false
    tellStale(waiting.build, waiting.notice)
    return true
  }

  function withAdoptedDeployment(followed: FollowedBuild): FollowedBuild {
    return followed.adopted ? withListedDeployment(followed) : followed
  }

  function checkParked() {
    const resolved = parked.map((entry) => ({
      ...entry,
      build: withAdoptedDeployment(entry.build),
    }))
    const waiting = resolved.filter((entry) => !isSettledByListing(entry))
    const changed = resolved.some(
      (entry, index) => entry.build !== parked[index].build,
    )
    if (changed || waiting.length !== parked.length) setParked(waiting)
  }

  function letGo() {
    forgetBuild()
    if (!followsBuild.value) build.value = null
    else if (parked.length > 0) closeThenFollowParked()
    else close()
  }

  function checkUnsettled(current: FollowedBuild, id: ToastId) {
    if (isAbandoned(current)) {
      markTold(current)
      useToast().dismiss(id)
      letGo()
    } else if (failedDeployment(current)) {
      settle({ ...current, stage: 'failed' })
      tellListedFailure(current, id)
      if (followsBuild.value && isHidden.value && parked.length > 0)
        closeThenFollowParked()
    } else if (isStale(current)) {
      tellStale(current, id)
      letGo()
    }
  }

  async function checkLanded() {
    await useDeploymentPickStore().load()
    if (!resumeCheck) return
    checkParked()
    checkCurrent()
    if (!isInFlight(build.value) && parked.length === 0) stopResumeCheck()
  }

  function checkCurrent() {
    const followed = build.value
    if (!followed || !isInFlight(followed) || buildNotice === undefined) return
    const current = withAdoptedDeployment(followed)
    if (current !== followed) settle(current)
    const landed = landedDeployment(current)
    if (landed)
      finishFromListing(
        { ...current, deploymentId: landed.deployment_id },
        buildNotice,
      )
    else if (isListedDeploying(current))
      settle({ ...current, stage: 'deploying' })
    else checkUnsettled(current, buildNotice)
  }

  function isListedDeploying(current: FollowedBuild): boolean {
    if (current.stage !== 'building' || !current.deploymentId) return false
    const listed = useDeploymentPickStore().deployments.find(
      (deployment) =>
        deployment.deployment_id === current.deploymentId &&
        deployment.release_id === current.releaseId,
    )
    return !!listed && listedBuildStage(listed) === 'deploying'
  }

  function checkWhileQuiet() {
    if (resumeCheck) return
    resumeCheck = setInterval(
      () => void checkLanded(),
      PLATFORM_FRAME_RESUME_CHECK_MS,
    )
  }

  function isResumable(): boolean {
    if (!isAvailable()) return false
    const owner = currentOwner()
    return owner.accountId !== null && owner.workspaceId !== null
  }

  function resume(): boolean {
    const origin = platformFrameOrigin()
    if (!isResumable() || origin === null) return false
    if (session.value || build.value) return false
    const owner = currentOwner()
    const keptParked = readParked().filter((waiting) =>
      isOwnedBy(waiting, owner),
    )
    const kept = readKeptBuild() ?? keptParked.pop() ?? null
    if (!kept) return false
    if (!isOwnedBy(kept, owner)) {
      forgetBuild()
      return false
    }
    setParked(
      keptParked.map((waiting) => ({ build: waiting, notice: ownNotice() })),
    )
    for (const waiting of keptParked) showBuildModels(waiting)
    build.value = kept
    const notice = nextBuildNotice()
    keepBuild(kept)
    mountFollow(kept, origin)
    isHidden.value = true
    if (!kept.adopted && !showBuildModels(kept))
      noticeBuildStarted(kept, notice)
    checkWhileQuiet()
    return true
  }

  function markTold(followed: FollowedBuild) {
    forgetForBrowser(followed.releaseId)
    missingFromListing.delete(followed.deploymentId)
    toldReleases.delete(followed.releaseId)
    toldReleases.add(followed.releaseId)
    keepTold(toldReleases)
  }

  function isSameBuild(known: FollowedBuild, listed: FollowedBuild): boolean {
    return (
      known.releaseId === listed.releaseId &&
      (!known.deploymentId || known.deploymentId === listed.deploymentId)
    )
  }

  function isTracked(listed: FollowedBuild): boolean {
    const followed = [build.value, ...parked.map((entry) => entry.build)]
    return (
      toldReleases.has(listed.releaseId) ||
      followed.some((known) => known !== null && isSameBuild(known, listed))
    )
  }

  function listedInFlight(owner: BuildOwner): FollowedBuild[] {
    const pickStore = useDeploymentPickStore()
    const { state } = pickStore
    if (!('buildsVisible' in state) || !state.buildsVisible) return []
    const now = Date.now()
    return [...pickStore.deployments]
      .filter((deployment) => !startedHere.has(deployment.deployment_id))
      .filter(
        (deployment) => !settledReleases.has(listedReleaseKey(deployment)),
      )
      .sort((a, b) => listedCreatedAt(a) - listedCreatedAt(b))
      .map((deployment) => followingListed(deployment, owner, now))
      .filter(
        (listed): listed is FollowedBuild =>
          listed !== null && !isTracked(listed),
      )
  }

  function noteStartedHere(deployments: readonly WorkspaceDeployment[]) {
    const before = startedHere.size
    for (const [deploymentId, start] of useDeploymentStartStore().starts)
      if (start.phase === 'requested') startedHere.add(deploymentId)
    let changed = startedHere.size !== before
    for (const deploymentId of startedHere) {
      const listed = deployments.find(
        (deployment) => deployment.deployment_id === deploymentId,
      )
      if (listed && !isListedInFlight(listed)) {
        startedHere.delete(deploymentId)
        changed = true
      }
    }
    if (changed) keepStartedHere(startedHere)
  }

  function noteSettled(deployments: readonly WorkspaceDeployment[]) {
    for (const deployment of deployments)
      if (!isListedInFlight(deployment))
        settledReleases.add(listedReleaseKey(deployment))
  }

  function isFrameFree(): boolean {
    if (!session.value) return build.value === null
    return followsBuild.value && isHidden.value && !holdsFrame(build.value)
  }

  function withListedDeployment(started: FollowedBuild): FollowedBuild {
    if (started.deploymentId || started.kind !== 'new') return started
    const listed = useDeploymentPickStore().deployments.filter(
      (deployment) => deployment.release_id === started.releaseId,
    )
    if (listed.length !== 1) return started
    const resolved = { ...started, deploymentId: listed[0].deployment_id }
    keepResolvedForBrowser(resolved)
    return resolved
  }

  function startedInThisBrowser(owner: BuildOwner): FollowedBuild[] {
    const { state } = useDeploymentPickStore()
    if (!('buildsVisible' in state) || !state.buildsVisible) return []
    return readBrowserBuilds()
      .filter((started) => isOwnedBy(started, owner) && !isTracked(started))
      .map((started) => ({ ...withListedDeployment(started), adopted: true }))
  }

  function listedSince(adopted: FollowedBuild): number {
    const listed = useDeploymentPickStore().deployments.find((deployment) =>
      adopted.deploymentId
        ? deployment.deployment_id === adopted.deploymentId
        : deployment.release_id === adopted.releaseId,
    )
    return listed ? listedCreatedAt(listed) : adopted.startedAt
  }

  function oldestFirst(
    adopted: FollowedBuild[],
    startedEarlier: FollowedBuild[],
  ): FollowedBuild[] {
    return [
      ...adopted.map((build) => ({ build, since: listedSince(build) })),
      ...startedEarlier.map((build) => ({ build, since: build.startedAt })),
    ]
      .sort((a, b) => a.since - b.since)
      .map(({ build }) => build)
  }

  function adoptNewest(listed: FollowedBuild[], origin: string) {
    const newest = listed.at(-1)
    if (!newest) return
    const waiting = parked
    if (session.value) close()
    setParked([
      ...listed
        .slice(0, -1)
        .map((older) => ({ build: older, notice: ownNotice() })),
      ...waiting,
    ])
    for (const older of listed.slice(0, -1)) showBuildModels(older)
    build.value = newest
    const notice = nextBuildNotice()
    keepBuild(newest)
    mountFollow(newest, origin)
    isHidden.value = true
    if (!newest.adopted && !showBuildModels(newest))
      noticeBuildStarted(newest, notice)
  }

  function followListed(): boolean {
    const { deployments } = useDeploymentPickStore()
    noteStartedHere(deployments)
    noteSettled(deployments)
    if (resume()) return true
    const origin = platformFrameOrigin()
    if (!isResumable() || origin === null) return false
    const owner = currentOwner()
    const startedEarlier = startedInThisBrowser(owner)
    const listed = oldestFirst(
      listedInFlight(owner).filter(
        (adopted) =>
          !startedEarlier.some((started) => isSameBuild(started, adopted)),
      ),
      startedEarlier,
    )
    if (listed.length === 0) return false
    if (isFrameFree()) adoptNewest(listed, origin)
    else
      setParked([
        ...listed.map((waiting) => ({ build: waiting, notice: ownNotice() })),
        ...parked,
      ])
    if (startedEarlier.length > 0) {
      checkParked()
      checkCurrent()
    }
    checkWhileQuiet()
    return true
  }

  function parkRunningBuild(releaseId: string): boolean {
    const running = runningEntry()
    if (!running || running.build.releaseId === releaseId) return false
    setParked([...parked, running])
    checkWhileQuiet()
    return true
  }

  function startBuild(
    message: Extract<FrameMessage, { type: 'build-started' }>,
  ) {
    const pickStore = useDeploymentPickStore()
    const running =
      message.kind === 'update'
        ? pickStore.deployments.find(
            (deployment) => deployment.deployment_id === message.deploymentId,
          )
        : undefined
    const isNew = build.value?.buildId !== message.buildId
    const keptRunning = parkRunningBuild(message.releaseId)
    cancelFinishGrace()
    isLimitShown.value = false
    forgetBuildModels(message.releaseId)
    if (!keptRunning) dropBuildModels(build.value)
    build.value = keepStartOf(
      build.value,
      startFollowing(message, running, currentOwner()),
    )
    buildSessionId.value = session.value?.id ?? null
    reportBuilderExit('build_started')
    if (isNew) trackDeploymentCreateClicked(build.value)
    keepBuild(build.value)
    keepForBrowser(build.value)
    const notice = nextBuildNotice()
    if (!showBuildModels(build.value)) noticeBuildStarted(build.value, notice)
    void pickStore.load()
  }

  async function reloadOntoVersion(deployment: string) {
    if (!(await confirmUnsavedWorkBeforeSwitch(deployment, { reload: true })))
      return
    const pickStore = useDeploymentPickStore()
    if (pickStore.isSwitching) return
    skipLeavePromptOnce()
    reloadForDeploymentSwitch(() => void pickStore.load())
  }

  async function switchToBuilt(done: FollowedBuild) {
    const pickStore = useDeploymentPickStore()
    let backstop: ReturnType<typeof setTimeout> | undefined
    const loaded = await Promise.race([
      pickStore.load().then(() => true),
      new Promise<false>((resolve) => {
        backstop = setTimeout(
          () => resolve(false),
          DEPLOYMENT_LISTING_BACKSTOP_MS,
        )
      }),
    ]).finally(() => clearTimeout(backstop))
    if (pickStore.isSwitching) return
    if (!loaded || pickStore.state.phase !== 'ready') {
      useToast().error(t('deploymentSwitcher.failedToSwitch'), {
        description: t('platformFrame.switchListingUnavailable'),
        duration: 8000,
      })
      return
    }
    const target = pickStore.deployments.find(
      (deployment) => deployment.deployment_id === done.deploymentId,
    )
    if (target?.status !== 'ready') {
      pickStore.requestSwitcherOpen()
      return
    }
    trackDeploymentSwitchClicked('build_ready', target.deployment_id)
    await switchToDeployment(target.deployment_id, done.deploymentName)
  }

  function tellReady(done: FollowedBuild, id: ToastId) {
    markTold(done)
    const pickStore = useDeploymentPickStore()
    const runsHere =
      done.kind === 'update' &&
      pickStore.bootDeployment?.deployment_id === done.deploymentId
    noticeBuildReady(done, id, {
      switchTo: () => switchToBuilt(done),
      reload: runsHere
        ? () => void reloadOntoVersion(done.deploymentName)
        : null,
    })
  }

  function finishReady(done: FollowedBuild, id: ToastId) {
    if (done.stage !== 'finishing') {
      tellReady(done, id)
      void useDeploymentPickStore().load()
    }
    forgetBuild()
    closeThenFollowParked()
  }

  function finishFromListing(done: FollowedBuild, id: ToastId) {
    if (parked.length === 0) stopResumeCheck()
    forgetBuild()
    finishBuildModels(done)
    tellReady(done, id)
    if (!followsBuild.value) {
      build.value = null
      buildSessionId.value = null
      return
    }
    if (parked.length > 0) {
      closeThenFollowParked()
      return
    }
    build.value = { ...done, stage: 'finishing' }
    finishGrace = setTimeout(() => {
      if (followsBuild.value) closeThenFollowParked()
    }, PLATFORM_FRAME_FINISH_GRACE_MS)
  }

  function viewDetails(failed: FollowedBuild, section?: 'deployments') {
    return () => {
      window.open(
        platformVersionPageUrl(failed, section),
        '_blank',
        'noopener,noreferrer',
      )
    }
  }

  function settle(next: FollowedBuild) {
    build.value = next
    if (isInFlight(next)) {
      keepBuild(next)
      if (next.adopted) keepResolvedForBrowser(next)
      else keepForBrowser(next)
    } else {
      markTold(next)
      forgetBuild()
    }
  }

  function reportFailure(
    failed: FollowedBuild,
    message: Extract<FrameMessage, { type: 'build-failed' | 'deploy-failed' }>,
  ) {
    if (failed.adopted) return
    reportError(new Error(message.reason || message.type), {
      surface: 'workspace',
      errorType:
        message.type === 'build-failed'
          ? 'error_building_custom_deployment'
          : 'error_deploying_custom_deployment',
      level: 'warning',
      tags: { kind: failed.kind },
      context: {
        buildId: failed.buildId,
        releaseId: failed.releaseId,
        deploymentId: failed.deploymentId,
      },
    })
  }

  function tellOutcome(
    current: FollowedBuild,
    next: FollowedBuild,
    id: ToastId,
    message: FrameMessage,
  ) {
    if (message.type === 'deployment-ready') finishReady(next, id)
    if (message.type !== 'build-failed' && message.type !== 'deploy-failed')
      return
    if (current.stage !== 'failed') reportFailure(next, message)
    tellFailed(
      next,
      id,
      { failed: message.type, reason: message.reason },
      viewDetails(
        next,
        message.type === 'deploy-failed' ? 'deployments' : undefined,
      ),
      message.type === 'build-failed' ? 'build' : 'deploy',
    )
    if (isHidden.value && parked.length > 0) closeThenFollowParked()
  }

  function follow(message: FrameMessage) {
    const current = build.value
    const id = buildNotice
    if (!current || id === undefined || !isAbout(current, message)) return
    if (!isReadyNewsFor(current, message)) return
    const next = advanceBuild(current, message)
    settle(next)
    reflectInBuildModels(next, message)
    tellOutcome(current, next, id, message)
  }

  function signedInBySessionOnly(): boolean {
    const authStore = useAuthStore()
    return !authStore.currentUser && !!authStore.sessionUser
  }

  function reloadForSignIn() {
    if (retriedSignIn || retryTimer || !signedInBySessionOnly()) return
    retriedSignIn = true
    retryTimer = setTimeout(() => {
      retryTimer = undefined
      const current = session.value
      if (!current) return
      stopBridge?.()
      stopBridge = undefined
      const wasBuildFrame = followsBuild.value
      session.value = { ...current, id: ++sessions, shownStep: undefined }
      if (wasBuildFrame) buildSessionId.value = session.value.id
      contentHeight.value = null
      isLimitShown.value = false
      isSignedOut.value = false
      waitForAnswer()
    }, PLATFORM_FRAME_SIGN_IN_RETRY_MS)
  }

  function takeSignInHandoff(handedOff: boolean) {
    stopWaiting()
    isUnanswered.value = !handedOff
  }

  function takeReady(signedIn: boolean) {
    contentHeight.value = null
    isLimitShown.value = false
    isSignedOut.value = !signedIn
    if (session.value?.shownStep)
      session.value = { ...session.value, shownStep: undefined }
    stopWaiting()
    isUnanswered.value = false
    if (signedIn) cancelRetry()
    else reloadForSignIn()
  }

  function takeDismiss() {
    if (!followsBuild.value && !session.value?.request.canvas) return
    reportBuilderExit('back_to_cloud')
    dismiss()
  }

  function takeEscape() {
    reportBuilderExit('dismissed')
    dismiss()
  }

  function takeStarterCredit({
    releaseId,
    offer: body,
  }: Extract<FrameMessage, { type: 'starter-credit' }>) {
    const owner = session.value?.owner
    if (!owner?.accountId || !owner.workspaceId) return
    const offer = readOffer({ deployment_trial: body }, owner.workspaceId)
    if (!offer) return
    const isCurrent = () => isStillOwner(owner)
    const userId = owner.accountId
    if (offer.state === 'active') {
      showCreditReceived({
        notice: {
          userId,
          offer,
          message: 'build_confirmation',
          reason: offer.state,
        },
        isCurrent,
      })
      return
    }
    const refused = build.value
    if (refused?.releaseId !== releaseId) return
    showDeployPayment({
      notice: { userId, offer, message: 'deploy_payment', reason: offer.state },
      isCurrent,
      deploymentName:
        refused.deploymentName || t('deploymentSwitcher.newDeploymentName'),
    })
    if (buildNotice !== undefined) useToast().dismiss(buildNotice)
    dismiss()
  }

  function take(message: FrameMessage) {
    if (message.type === 'builder-state') {
      builderState = message
      return
    }
    if (message.type === 'ready') takeReady(message.signedIn)
    if (message.type === 'step-shown') showStep(message.step)
    else if (message.type === 'content-height')
      contentHeight.value = message.height
    else if (message.type === 'limit-shown') isLimitShown.value = message.shown
    else if (message.type === 'build-started') startBuild(message)
    else if (message.type === 'dismiss') takeDismiss()
    else if (message.type === 'escape') takeEscape()
    else if (message.type === 'starter-credit') takeStarterCredit(message)
    else follow(message)
  }

  function showStep(step: 'models') {
    const current = session.value
    if (
      !current ||
      current.request.step !== 'preinstall' ||
      current.shownStep === step
    )
      return
    session.value = { ...current, shownStep: step }
    contentHeight.value = null
    isLimitShown.value = false
  }

  function attach(frame: Window) {
    const current = session.value
    if (!current) return
    stopBridge?.()
    const authStore = useAuthStore()
    stopBridge = connectPlatformFrame({
      frame,
      platformOrigin: current.platformOrigin,
      nonce: current.nonce,
      workflow: current.workflow,
      account: {
        uid: () => authStore.currentUser?.uid ?? null,
        idToken: () => authStore.getIdToken(),
      },
      onMessage: (message) => {
        if (session.value?.nonce !== current.nonce) return
        if (!isStillOwner(current.owner)) return
        take(message)
      },
      onSignInHandoff: (handedOff) => {
        if (session.value?.nonce !== current.nonce) return
        takeSignInHandoff(handedOff)
      },
    })
  }

  return {
    session,
    contentHeight,
    isLimitShown,
    isSignedOut,
    isUnanswered,
    build,
    parkedBuilds,
    followsBuild,
    isHidden,
    isShown,
    isAvailable,
    isResumable,
    open,
    resume,
    followListed,
    attach,
    reveal,
    reportBuilderExit,
    dismiss,
    close,
  }
})
