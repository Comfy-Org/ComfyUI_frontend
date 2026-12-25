import type { ReleaseUnsupportedPack } from '@comfyorg/ingest-types'
import { zWorkspaceDeployment } from '@comfyorg/ingest-types/zod'
import { reportError } from '@comfyorg/telemetry/reportError'
import { defineStore } from 'pinia'
import { computed, shallowRef, watch } from 'vue'

import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { currentProjectId } from '@/platform/remote/ingest/selectedProject'
import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'
import {
  DEPLOYMENT_LISTING_BACKSTOP_MS,
  DEPLOYMENT_LISTING_CACHE_MS,
  DEPLOYMENT_LISTING_RETRY_DELAYS_MS,
} from '@/platform/workspace/api/deploymentListingTimeouts'
import type {
  DeploymentListingRechecks,
  WorkspaceDeployment,
} from '@/platform/workspace/api/workspaceApi'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import {
  hasDeploymentLink,
  readDeploymentHint,
  setDeploymentHint,
  setUnconfirmedCloudHint,
} from '@/platform/workspace/deploymentHint'
import type {
  DeploymentPickEvent,
  DeploymentPickSource,
  DeploymentPickState,
} from '@/platform/workspace/deploymentPickState'
import {
  changeBetween,
  loadedEvent,
  reduceDeploymentPick,
} from '@/platform/workspace/deploymentPickState'
import type { ReloadProjectSelection } from '@/platform/workspace/deploymentSwitchProject'
import {
  forgetDeploymentSwitchProject,
  hasPendingDeploymentSwitchProject,
  peekDeploymentSwitchProject,
  takeDeploymentSwitchProject,
} from '@/platform/workspace/deploymentSwitchProject'
import {
  prepareDeploymentSwitchReload,
  reloadPreparedDeploymentSwitch,
} from '@/platform/workspace/deploymentSwitchReload'
import type {
  HeldStatuses,
  LearnedStatus,
} from '@/platform/workspace/heldDeploymentStatus'
import {
  holdStatus as withHeldStatus,
  isHeldAt,
  releaseHeldStatuses,
  withHeldStatuses,
  withoutHold,
} from '@/platform/workspace/heldDeploymentStatus'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'
import {
  trackProjectActionRefusedFromError,
  trackRunTargetFallbackApplied,
  trackRunTargetUnavailable,
} from '@/platform/workspace/projects/projectsTelemetry'
import { currentReloadProjectSelection } from '@/platform/workspace/projects/reloadProjectSelection'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

type NoPickReason = 'noTargets' | 'needsPick' | 'pickGone'

/** Returned when a switch attempt was superseded, canceled by scope change, or aborted before server mutation. */
export const DEPLOYMENT_SWITCH_CANCELED = Symbol('deploymentSwitchCancelled')

export type DeploymentSwitchOutcome =
  | string
  | null
  | typeof DEPLOYMENT_SWITCH_CANCELED

type LinkPickOptions = {
  isCurrent?: () => boolean
  beforeReload?: (signal: AbortSignal) => Promise<void>
}

type LinkPickOutcome =
  | { kind: 'picked' }
  | { kind: 'unchanged' }
  | { kind: 'superseded' }
  | { kind: 'timedOut' }
  | { kind: 'refused'; message: string }

/**
 * The deployment this browser runs on and the deployments it may pick
 * (FE-2434), plus the workspace's default deployment an owner sets for
 * members with no pick of their own (BE-17480). A deployment keeps its URL
 * while its owner updates it to new Releases, so a pick follows those updates.
 *
 * A pick changes what the editor is served at boot (the node
 * catalog of the Release the deployment runs and its packs' JavaScript), so a successful pick or clear reloads
 * the page rather than patching the running editor.
 */
export const useDeploymentPickStore = defineStore('deploymentPick', () => {
  const workspaceStore = useTeamWorkspaceStore()
  const projectsStore = useProjectsStore()

  const state = shallowRef<DeploymentPickState>({ phase: 'idle' })

  function dispatch(event: DeploymentPickEvent) {
    state.value = reduceDeploymentPick(state.value, event)
  }

  const heldStatuses = shallowRef<HeldStatuses>(new Map())
  const deployments = computed(() =>
    'deployments' in state.value
      ? withHeldStatuses(state.value.deployments, heldStatuses.value)
      : [],
  )

  function holdStatus(deploymentId: string, learned: LearnedStatus) {
    const now = Date.now()
    const isNewHold = !isHeldAt(heldStatuses.value, deploymentId, now)
    heldStatuses.value = withHeldStatus(
      heldStatuses.value,
      deploymentId,
      learned,
      now,
    )
    if (!isNewHold) return
    clearTimeout(holdTimers.get(deploymentId))
    holdTimers.set(
      deploymentId,
      setTimeout(() => {
        holdTimers.delete(deploymentId)
        void load()
      }, DEPLOYMENT_LISTING_CACHE_MS),
    )
  }

  function holdStarted(deploymentId: string, answered: string) {
    if (!heldStatuses.value.has(deploymentId)) return
    const status = zWorkspaceDeployment.shape.status.safeParse(answered)
    if (!status.success || status.data === 'ready') {
      heldStatuses.value = withoutHold(heldStatuses.value, deploymentId)
      clearHoldTimers(heldStatuses.value)
      return
    }
    holdStatus(deploymentId, { status: status.data, canStart: false })
  }

  const holdTimers = new Map<string, ReturnType<typeof setTimeout>>()

  function clearHoldTimers(keep: HeldStatuses) {
    for (const [deploymentId, timer] of holdTimers) {
      if (keep.has(deploymentId)) continue
      clearTimeout(timer)
      holdTimers.delete(deploymentId)
    }
  }

  function openHolds(now: number): string[] {
    return [...heldStatuses.value.keys()].filter((deploymentId) =>
      isHeldAt(heldStatuses.value, deploymentId, now),
    )
  }

  const pickedDeploymentId = computed(() =>
    'pickedDeploymentId' in state.value ? state.value.pickedDeploymentId : null,
  )
  const pickRequired = computed(
    () => 'pickRequired' in state.value && state.value.pickRequired,
  )
  const pickedDeployment = computed(
    () =>
      deployments.value.find(
        (d) => d.deployment_id === pickedDeploymentId.value,
      ) ?? null,
  )
  const pickSource = computed<DeploymentPickSource | null>(() =>
    'pickSource' in state.value ? state.value.pickSource : null,
  )
  /**
   * The workspace's default deployment when it is gone: still recorded, so
   * an owner can clear it, but members on it run on Comfy Cloud.
   */
  const goneDefaultDeploymentId = computed(() =>
    'goneDefaultDeploymentId' in state.value
      ? state.value.goneDefaultDeploymentId
      : null,
  )
  const sawPickGone = shallowRef(false)
  const goneDeployment = computed<'pick' | 'default' | null>(() => {
    if (sawPickGone.value) return 'pick'
    if (
      goneDefaultDeploymentId.value !== null &&
      pickSource.value !== 'browser'
    ) {
      return 'default'
    }
    return null
  })
  const defaultDeploymentId = computed(() =>
    'defaultDeploymentId' in state.value
      ? state.value.defaultDeploymentId
      : null,
  )
  const defaultDeployment = computed(
    () =>
      deployments.value.find(
        (d) => d.deployment_id === defaultDeploymentId.value,
      ) ?? null,
  )
  /**
   * True when this browser has no pick of its own and so runs on whatever
   * the workspace says: its default deployment, or Comfy Cloud without one.
   */
  const followsWorkspace = computed(() => pickSource.value !== 'browser')
  const canSetDefault = computed(() =>
    pendingServerFact(
      'BE-28181',
      workspaceStore.activeWorkspace?.role === 'owner',
    ),
  )
  /**
   * True once a listing has answered, and while a reload of it is in flight.
   * False before any listing answers, when the account cannot pick, and when
   * the load failed with no listing to show. A listing that answered is shown
   * even when a newer load fails or never answers.
   */
  const isVisible = computed(() => 'deployments' in state.value)
  const isSwitching = computed(() => state.value.phase === 'switching')
  const listingRefused = shallowRef(false)
  const needsPickAfterSwitch = shallowRef(false)
  const pickNotPermitted = shallowRef(false)
  const sharedCloudRefusedForProject = shallowRef<string | null>(null)
  const awaitingProjectListing = shallowRef(false)
  const reconcilingProjectSwitch = shallowRef(false)
  let onProjectListingReady: (() => void) | undefined
  let pickNotPermittedRequestCutoff = 0
  let selectionGeneration = 0
  let nextSwitchAttempt = 0
  const isDefaultProject = computed(
    () =>
      projectsStore.available &&
      projectsStore.selectedProject?.is_default === true,
  )
  const isNonDefaultProject = computed(
    () =>
      projectsStore.available &&
      projectsStore.selectedProject !== undefined &&
      !projectsStore.selectedProject.is_default,
  )
  const sharedCloudAllowed = computed(() => {
    if (!projectsStore.available) return true
    const project = projectsStore.selectedProject
    if (!project) return true
    if (sharedCloudRefusedForProject.value === project.id) return false
    return project.shared_cloud_allowed
  })
  const noPickReason = computed<NoPickReason | null>(() => {
    if (
      projectsStore.available &&
      (awaitingProjectListing.value || reconcilingProjectSwitch.value)
    ) {
      return 'needsPick'
    }
    if (!projectsStore.available || !isVisible.value) return null
    if (!isNonDefaultProject.value) {
      return needsPickAfterSwitch.value || pickRequired.value
        ? 'needsPick'
        : null
    }
    return resolveNoPickReason({
      sharedCloudAllowed: sharedCloudAllowed.value,
      hasDeployments: deployments.value.length > 0,
      needsPick:
        needsPickAfterSwitch.value ||
        pickNotPermitted.value ||
        (pickRequired.value && !sawPickGone.value),
      sawPickGone: sawPickGone.value,
      hasPickedDeployment: pickedDeploymentId.value !== null,
    })
  })
  /**
   * The deployment this page booted on, from the first listing that
   * answered: null for Comfy Cloud (a gone pick, a rollout refusal, an ingest
   * without these routes, or a boot listing the editor gave up on; see
   * `bootOnComfyCloud`), undefined before the model source is known. The
   * editor's node catalog is that deployment's Release as it was at boot,
   * since a pick or a workspace switch reloads the page.
   */
  const bootDeployment = shallowRef<WorkspaceDeployment | null | undefined>(
    undefined,
  )
  /**
   * A change made elsewhere since this page booted that its nodes do not
   * show, read from the latest listing: `release` when its deployment now
   * runs another Release, `deployment` when it now runs on another
   * deployment or Comfy Cloud with other nodes (an owner changed the
   * default it follows, or its pick is gone). Null when nothing changed.
   */
  const changeSinceBoot = computed(() => {
    const boot = bootDeployment.value
    if (boot === undefined || !isVisible.value || noPickReason.value !== null) {
      return null
    }
    return changeBetween(boot, pickedDeployment.value)
  })
  const unsupportedPacks = shallowRef<ReleaseUnsupportedPack[]>([])

  watch(bootDeployment, async (boot) => {
    if (!boot || !workspaceStore.workspaceId) return
    try {
      const answer = await workspaceApi.getReleaseUnsupportedPacks()
      if (answer.release_id === boot.release_id) {
        unsupportedPacks.value = answer.packs
      }
    } catch (err) {
      reportError(err, {
        surface: 'workspace',
        errorType: 'error_loading_release_unsupported_packs',
        level: 'warning',
      })
    }
  })

  /**
   * The pack the boot deployment's build could not load for this Comfy
   * Registry id, matched on its registry id, then its folder.
   */
  function unsupportedPackFor(
    cnrId: string,
  ): ReleaseUnsupportedPack | undefined {
    const packs = unsupportedPacks.value
    return (
      packs.find((pack) => pack.registry_id === cnrId) ??
      packs.find((pack) => pack.folder === cnrId)
    )
  }
  const switcherOpenAsks = shallowRef(0)
  /** How many mounted switchers can answer `requestSwitcherOpen`. */
  const switcherMounts = shallowRef(0)

  function requestSwitcherOpen() {
    switcherOpenAsks.value++
  }

  /**
   * Orders the answers. Each `load()` takes the next number (`latestRequest`);
   * `lastApplied` is the number of the newest answer put on screen. A listing
   * or a 403 applies when it is newer than that, so a listing that answered
   * stays shown when a newer load fails or never answers; an older listing
   * still passes on a gone pick it reports. A plain failure
   * applies only when it is the latest load asked for and nothing newer has
   * applied, so it never replaces a listing that may still arrive. A default
   * the server took moves `lastApplied` up to `latestRequest`, which drops
   * every listing asked for before the change.
   */
  let latestRequest = 0
  let lastApplied = 0
  const reportedLoadFailures = new Set<'sentry' | 'datadogOnly'>()
  let requestBeforeStart: ReadonlyMap<string, number> = new Map()

  function load(): Promise<void> {
    return loadListing([])
  }

  /**
   * Name a deployment whose start the server took on every listing, until one
   * asked for after the start offers Start on it again or no longer lists it.
   */
  function followStart(deploymentId: string) {
    requestBeforeStart = new Map(requestBeforeStart).set(
      deploymentId,
      latestRequest,
    )
  }

  function forgetSettledStarts(
    request: number,
    deployments: readonly WorkspaceDeployment[],
  ) {
    requestBeforeStart = new Map(
      [...requestBeforeStart].filter(([deploymentId, beforeStart]) => {
        if (request <= beforeStart) return true
        const listed = deployments.find((d) => d.deployment_id === deploymentId)
        return listed?.can_start === false
      }),
    )
  }

  async function loadListing(retryDelaysMs: readonly number[]): Promise<void> {
    const id = workspaceStore.workspaceId
    if (!id) return
    const projectId = currentProjectId()
    const request = ++latestRequest
    let requestedAt = Date.now()
    const stillSameScope = () =>
      workspaceStore.workspaceId === id && currentProjectId() === projectId
    const event = await listingEvent(
      id,
      {
        startedDeploymentIds: [...requestBeforeStart.keys()],
        refusedDeploymentIds: openHolds(Date.now()),
      },
      retryDelaysMs,
      stillSameScope,
      (err) => noteLoadFailure(id, err),
      () => {
        requestedAt = Date.now()
      },
    )
    if (!stillSameScope()) return
    if (event.type === 'loaded') forgetSettledStarts(request, event.deployments)
    if (applyAnswer(id, request, event) && event.type === 'loaded') {
      heldStatuses.value = releaseHeldStatuses(
        heldStatuses.value,
        requestedAt,
        event.deployments,
      )
      clearHoldTimers(heldStatuses.value)
    }
  }

  function applyLoadFailed(request: number, event: DeploymentPickEvent): void {
    if (request !== latestRequest) return
    dispatch(event)
    if (isNonDefaultProject.value) return
    awaitingProjectListing.value = false
    reconcilingProjectSwitch.value = false
  }

  function applyLoadedEvent(
    gonePickedDeploymentId: string | null,
    request: number,
  ): void {
    noteListing(gonePickedDeploymentId, request)
    const onReady = onProjectListingReady
    onProjectListingReady = undefined
    if (onReady) {
      reconcilingProjectSwitch.value = true
      onReady()
    }
    awaitingProjectListing.value = false
  }

  function applyRefusedEvent(): void {
    onProjectListingReady = undefined
    awaitingProjectListing.value = false
    reconcilingProjectSwitch.value = false
    if (bootDeployment.value === undefined) bootDeployment.value = null
  }

  function applyAnswer(
    workspaceId: string,
    request: number,
    event: DeploymentPickEvent,
  ): boolean {
    if (request <= lastApplied) {
      if (event.type === 'loaded') keepPickGone(event.gonePickedDeploymentId)
      return false
    }
    if (event.type === 'loadFailed') {
      applyLoadFailed(request, event)
      return false
    }
    lastApplied = request
    dispatch(event)
    listingRefused.value = event.type === 'loadRefused'
    if (event.type === 'loaded') {
      applyLoadedEvent(event.gonePickedDeploymentId, request)
    } else if (event.type === 'loadRefused') {
      applyRefusedEvent()
    }
    rememberBootTarget(workspaceId)
    return true
  }

  function activeHintProjectId(): string | undefined {
    if (!projectsStore.available) return undefined
    const project = projectsStore.selectedProject
    return project && !project.is_default ? project.id : undefined
  }

  function noteLoadFailure(workspaceId: string, err: unknown) {
    const hintProjectId = activeHintProjectId()
    if (
      isTransient(err) &&
      readDeploymentHint(workspaceId, hintProjectId) === 'unknown' &&
      !hasDeploymentLink()
    ) {
      setUnconfirmedCloudHint(workspaceId, hintProjectId)
    }
    const datadogOnly = gotNoResponse(err) || isSessionRefused(err)
    const reportKind = datadogOnly ? 'datadogOnly' : 'sentry'
    if (
      reportedLoadFailures.has(reportKind) ||
      workspaceStore.workspaceId !== workspaceId
    )
      return
    reportedLoadFailures.add(reportKind)
    reportError(err, {
      surface: 'workspace',
      errorType: 'error_loading_deployment_listing',
      ...(datadogOnly && { sentryMode: 'never' }),
      ...(isSessionRefused(err) && {
        level: 'warning',
        tags: { status: 401, outcome: 'denied' },
      }),
    })
  }

  function rememberBootTarget(workspaceId: string) {
    setDeploymentHint(
      workspaceId,
      pickedDeployment.value?.deployment_id ?? null,
      activeHintProjectId(),
    )
  }

  interface SwitchScope {
    generation: number
    workspaceId: string
    projectId: string | undefined
    hintProjectId: string | undefined
    reloadProject: ReloadProjectSelection | null
  }

  function captureSwitchScope(workspaceId: string): SwitchScope {
    const baseReloadProject = currentReloadProjectSelection()
    const token = String(++nextSwitchAttempt)
    return {
      generation: selectionGeneration,
      workspaceId,
      projectId: currentProjectId(),
      hintProjectId: activeHintProjectId(),
      reloadProject: baseReloadProject ? { ...baseReloadProject, token } : null,
    }
  }

  function isSameSwitchScope(scope: SwitchScope): boolean {
    return (
      selectionGeneration === scope.generation &&
      workspaceStore.workspaceId === scope.workspaceId &&
      currentProjectId() === scope.projectId
    )
  }

  function isOwnReloadProjectSaved(
    project: ReloadProjectSelection | null,
  ): boolean {
    const saved = peekDeploymentSwitchProject()
    if (project === null) return saved === null
    return (
      saved !== null &&
      saved.workspaceId === project.workspaceId &&
      saved.projectId === project.projectId &&
      saved.token === project.token
    )
  }

  function forgetOwnSwitchProject(scope: SwitchScope): void {
    if (
      scope.reloadProject !== null &&
      isOwnReloadProjectSaved(scope.reloadProject)
    ) {
      forgetDeploymentSwitchProject()
    }
  }

  function endStaleSwitch(scope: SwitchScope): void {
    if (
      selectionGeneration === scope.generation &&
      state.value.phase === 'switching'
    ) {
      dispatch({ type: 'switchFailed' })
    }
  }

  function finishSwitchReload(
    scope: SwitchScope,
    deploymentId: string | null,
  ): DeploymentSwitchOutcome {
    if (!isSameSwitchScope(scope)) {
      forgetOwnSwitchProject(scope)
      endStaleSwitch(scope)
      return DEPLOYMENT_SWITCH_CANCELED
    }
    if (
      !isOwnReloadProjectSaved(scope.reloadProject) &&
      !prepareDeploymentSwitchReload(scope.reloadProject)
    ) {
      dispatch({ type: 'switchFailed' })
      return DEPLOYMENT_SWITCH_CANCELED
    }
    reloadOnto(scope.workspaceId, deploymentId, scope.hintProjectId)
    return null
  }

  function reloadOnto(
    workspaceId: string,
    deploymentId: string | null,
    hintProjectId: string | undefined,
  ) {
    lastApplied = latestRequest
    setDeploymentHint(workspaceId, deploymentId, hintProjectId)
    reloadPreparedDeploymentSwitch(() => {
      dispatch({ type: 'switchFailed' })
      void load()
    })
  }

  function keepPickGone(gonePickedDeploymentId: string | null) {
    if (gonePickedDeploymentId !== null && pickedDeployment.value === null) {
      sawPickGone.value = true
    }
  }

  function noteListing(gonePickedDeploymentId: string | null, request: number) {
    const afterRefusal = request > pickNotPermittedRequestCutoff
    if (gonePickedDeploymentId !== null) sawPickGone.value = true
    else if (pickedDeployment.value !== null) {
      sawPickGone.value = false
      if (afterRefusal) pickNotPermitted.value = false
    } else if (
      !sawPickGone.value &&
      !pickRequired.value &&
      sharedCloudAllowed.value &&
      afterRefusal
    ) {
      pickNotPermitted.value = false
    }
    if (bootDeployment.value === undefined) {
      bootDeployment.value = pickedDeployment.value
    }
  }

  let forgettingGonePick: AbortController | null = null
  let forgottenGonePickId: string | null = null

  async function forgetGonePick(): Promise<void> {
    const id = workspaceStore.workspaceId
    if (!id || state.value.phase !== 'ready') return
    const goneId = state.value.gonePickedDeploymentId
    if (goneId === null || goneId === forgottenGonePickId) return
    if (forgettingGonePick) return
    const controller = new AbortController()
    forgettingGonePick = controller
    try {
      await workspaceApi.clearDeployment(id, { signal: controller.signal })
    } catch (err) {
      if (!controller.signal.aborted) reportForgetFailure(err)
      return
    } finally {
      forgettingGonePick = null
    }
    forgottenGonePickId = goneId
    await load()
  }

  function reportForgetFailure(err: unknown) {
    const datadogOnly =
      gotNoResponse(err) || isSessionRefused(err) || isRefused(err)
    reportError(err, {
      surface: 'workspace',
      errorType: 'error_forgetting_gone_deployment_pick',
      level: 'warning',
      ...(datadogOnly && { sentryMode: 'never' }),
    })
  }

  watch(
    isSwitching,
    (switching) => {
      if (switching) forgettingGonePick?.abort()
    },
    { flush: 'sync' },
  )

  let firstLoad: Promise<void> | null = null

  /**
   * Another workspace, or another account (signed in without a reload), has
   * its own deployments: drop the old listing at once rather than show it
   * until the new one answers, and drop any listing still in flight. The
   * deployment this page booted on stays, since its nodes are still the
   * editor's until a reload.
   */
  watch(
    () => workspaceStore.workspaceId,
    () => {
      dispatch({ type: 'workspaceChanged' })
      heldStatuses.value = new Map()
      clearHoldTimers(heldStatuses.value)
      forgettingGonePick?.abort()
      sawPickGone.value = false
      needsPickAfterSwitch.value = false
      pickNotPermitted.value = false
      sharedCloudRefusedForProject.value = null
      awaitingProjectListing.value = false
      listingRefused.value = false
      lastApplied = latestRequest
      onProjectListingReady = undefined
      reconcilingProjectSwitch.value = false
      pickNotPermittedRequestCutoff = 0
      selectionGeneration++
      firstLoad = null
    },
    { flush: 'sync' },
  )

  function markNeedsPickAfterSwitch() {
    needsPickAfterSwitch.value = true
  }

  watch(noPickReason, (reason) => {
    if (reason === 'pickGone') trackRunTargetUnavailable('pick_gone')
    else if (reason === 'noTargets')
      trackRunTargetUnavailable('nothing_allowed')
  })

  watch(
    () =>
      isDefaultProject.value &&
      goneDeployment.value === 'pick' &&
      sharedCloudAllowed.value &&
      noPickReason.value === null,
    (fellBack) => {
      if (fellBack) trackRunTargetFallbackApplied()
    },
  )

  watch(
    () => projectsStore.revision,
    () => {
      sharedCloudRefusedForProject.value = null
    },
    { flush: 'sync' },
  )

  function refreshOnNotPermitted(
    options: {
      sharedCloudRefused?: boolean
      invalidateCurrentPick?: boolean
    } = {},
  ) {
    if (!projectsStore.available) return
    if (options.invalidateCurrentPick) {
      pickNotPermitted.value = true
      pickNotPermittedRequestCutoff = latestRequest
    }
    const projectId = projectsStore.selectedProject?.id ?? null
    if (options.sharedCloudRefused && projectId) {
      sharedCloudRefusedForProject.value = projectId
    }
    void projectsStore.load()
  }

  function notePickNotPermitted(
    options: { sharedCloudRefused?: boolean } = {},
  ) {
    refreshOnNotPermitted({ ...options, invalidateCurrentPick: true })
  }

  function finishProjectReconciliation() {
    reconcilingProjectSwitch.value = false
  }

  async function reloadForProjectSwitch(
    onListingReady?: () => void,
  ): Promise<void> {
    if (!projectsStore.available) return
    selectionGeneration++
    onProjectListingReady = onListingReady
    dispatch({ type: 'workspaceChanged' })
    heldStatuses.value = new Map()
    clearHoldTimers(heldStatuses.value)
    forgettingGonePick?.abort()
    sawPickGone.value = false
    needsPickAfterSwitch.value = false
    pickNotPermitted.value = false
    pickNotPermittedRequestCutoff = 0
    sharedCloudRefusedForProject.value = null
    awaitingProjectListing.value = true
    reconcilingProjectSwitch.value = Boolean(onListingReady)
    lastApplied = latestRequest
    await load()
  }

  async function loadProjectsAttempt(
    workspaceId: string,
    attempt: number,
    reportFailure: boolean,
  ) {
    let outcome =
      attempt === 0
        ? await projectsStore.ensureLoaded({ reportFailure })
        : await projectsStore.load({ reportFailure })
    while (
      outcome === 'superseded' &&
      workspaceStore.workspaceId === workspaceId
    ) {
      outcome = await projectsStore.ensureLoaded({ reportFailure })
    }
    return outcome
  }

  async function resolvePendingReloadProject(
    workspaceId: string,
  ): Promise<boolean> {
    for (let attempt = 0; ; attempt++) {
      const reportFailure = attempt >= DEPLOYMENT_LISTING_RETRY_DELAYS_MS.length
      const outcome = await loadProjectsAttempt(
        workspaceId,
        attempt,
        reportFailure,
      )
      if (workspaceStore.workspaceId !== workspaceId) return false
      if (
        outcome === 'loaded' ||
        outcome === 'not_available' ||
        !hasPendingDeploymentSwitchProject()
      ) {
        return true
      }
      if (reportFailure) {
        takeDeploymentSwitchProject()
        dispatch({ type: 'loadFailed' })
        return false
      }
      await new Promise((resolve) =>
        setTimeout(resolve, DEPLOYMENT_LISTING_RETRY_DELAYS_MS[attempt]),
      )
      if (workspaceStore.workspaceId !== workspaceId) return false
    }
  }

  function loadBootListing(): Promise<void> {
    const list = () => loadListing(DEPLOYMENT_LISTING_RETRY_DELAYS_MS)
    const settling = projectsStore.settleBootProject()
    return settling ? settling.then(list) : list()
  }

  /**
   * The page's first load, started at boot so the editor learns which
   * deployment it booted on; later calls wait on that same load. It retries
   * a failure with no definite answer (`DEPLOYMENT_LISTING_RETRY_DELAYS_MS`)
   * and reports only the last one.
   */
  function loadOnce(): Promise<void> {
    const id = workspaceStore.workspaceId
    if (!firstLoad && id) {
      firstLoad = hasPendingDeploymentSwitchProject()
        ? resolvePendingReloadProject(id).then((ready) =>
            ready ? loadBootListing() : undefined,
          )
        : loadBootListing()
    }
    return firstLoad ?? Promise.resolve()
  }

  /**
   * The editor starts on Comfy Cloud's models when the boot listing failed
   * or did not answer in time. A listing that answers later does not change
   * that; it shows as `changeSinceBoot` when it names a deployment.
   */
  function bootOnComfyCloud() {
    if (bootDeployment.value === undefined) bootDeployment.value = null
  }

  /**
   * Pick a deployment for this browser, or null for Comfy Cloud, then reload so
   * the editor boots on it. Resolves to the server's refusal, or null when
   * the pick took (the page is reloading) or there was nothing to do.
   * Choosing what this browser already runs on does nothing, so a browser
   * that follows the workspace default keeps following it. Picking Comfy
   * Cloud while following a default is this browser's own choice: it wins
   * over the default, until `followWorkspace` drops it.
   */
  async function pick(
    deploymentId: string | null,
  ): Promise<DeploymentSwitchOutcome> {
    const id = workspaceStore.workspaceId
    if (!id || state.value.phase !== 'ready') return null
    if (
      noPickReason.value === null &&
      deploymentId === pickedDeploymentId.value
    ) {
      return null
    }
    return pickAndReload(id, deploymentId)
  }

  async function pickTarget(
    deploymentId: string | null,
  ): Promise<DeploymentSwitchOutcome> {
    const id = workspaceStore.workspaceId
    if (!id || state.value.phase !== 'ready') return null
    return pickAndReload(id, deploymentId)
  }

  function runsOnComfyCloud(): boolean {
    if (listingRefused.value) return true
    return isVisible.value && pickedDeploymentId.value === null
  }

  async function pickFromLink(
    deploymentId: string | null,
    options: LinkPickOptions = {},
  ): Promise<LinkPickOutcome> {
    const id = workspaceStore.workspaceId
    if (!id || state.value.phase === 'switching') return { kind: 'unchanged' }
    let timeout: ReturnType<typeof setTimeout> | undefined
    const completed = await Promise.race([
      loadOnce().then(() => true),
      new Promise<false>((resolve) => {
        timeout = setTimeout(
          () => resolve(false),
          DEPLOYMENT_LISTING_BACKSTOP_MS,
        )
      }),
    ]).finally(() => clearTimeout(timeout))
    if (!completed) return { kind: 'timedOut' }
    if (
      workspaceStore.workspaceId !== id ||
      isSwitching.value ||
      options.isCurrent?.() === false
    ) {
      return { kind: 'unchanged' }
    }
    const alreadyOn =
      deploymentId === null
        ? runsOnComfyCloud()
        : deploymentId === pickedDeploymentId.value
    return alreadyOn
      ? reloadOntoExistingPick(id, deploymentId, options)
      : pickLinkAndReload(id, deploymentId, options)
  }

  async function reloadOntoExistingPick(
    workspaceId: string,
    deploymentId: string | null,
    options: LinkPickOptions,
  ): Promise<LinkPickOutcome> {
    const boot = bootDeployment.value
    if (boot === undefined || (boot?.deployment_id ?? null) === deploymentId)
      return { kind: 'unchanged' }

    const scope = captureSwitchScope(workspaceId)
    if (!prepareDeploymentSwitchReload(scope.reloadProject)) {
      return { kind: 'unchanged' }
    }
    dispatch({ type: 'switchStarted', target: deploymentId })
    return finishLinkPick(scope, deploymentId, options)
  }

  async function finishLinkPick(
    scope: SwitchScope,
    deploymentId: string | null,
    { isCurrent, beforeReload }: LinkPickOptions,
  ): Promise<LinkPickOutcome> {
    const cleanupIncomplete =
      beforeReload &&
      isCurrent?.() !== false &&
      !(await waitForLinkCleanup(beforeReload))
    if (!isSameSwitchScope(scope)) {
      forgetOwnSwitchProject(scope)
      endStaleSwitch(scope)
      return { kind: 'unchanged' }
    }
    const superseded = isCurrent?.() === false
    if (cleanupIncomplete || superseded) {
      forgetOwnSwitchProject(scope)
      lastApplied = latestRequest
      const refresh = load()
      if (!cleanupIncomplete) {
        let timeout: ReturnType<typeof setTimeout> | undefined
        await Promise.race([
          refresh,
          new Promise<void>((resolve) => {
            timeout = setTimeout(resolve, DEPLOYMENT_LISTING_BACKSTOP_MS)
          }),
        ]).finally(() => clearTimeout(timeout))
      }
      if (isSameSwitchScope(scope)) dispatch({ type: 'switchFailed' })
      return { kind: superseded ? 'superseded' : 'timedOut' }
    }
    return finishSwitchReload(scope, deploymentId) ===
      DEPLOYMENT_SWITCH_CANCELED
      ? { kind: 'unchanged' }
      : { kind: 'picked' }
  }

  async function pickLinkAndReload(
    workspaceId: string,
    deploymentId: string | null,
    options: LinkPickOptions,
  ): Promise<LinkPickOutcome> {
    const scope = captureSwitchScope(workspaceId)
    if (!prepareDeploymentSwitchReload(scope.reloadProject)) {
      return { kind: 'unchanged' }
    }
    dispatch({ type: 'switchStarted', target: deploymentId })
    const controller = new AbortController()
    let timeout: ReturnType<typeof setTimeout> | undefined
    const request =
      deploymentId === null
        ? workspaceApi.clearDeployment(workspaceId, {
            signal: controller.signal,
          })
        : workspaceApi.pickDeployment(
            workspaceId,
            { deployment_id: deploymentId },
            controller.signal,
          )
    const selection = request.then<LinkPickOutcome, LinkPickOutcome>(
      () => ({ kind: 'picked' }),
      (error: unknown) => {
        trackProjectActionRefusedFromError(error, 'deployments')
        return { kind: 'refused', message: errorMessage(error) }
      },
    )
    const outcome = await Promise.race([
      selection,
      new Promise<LinkPickOutcome>((resolve) => {
        timeout = setTimeout(() => {
          resolve({ kind: 'timedOut' })
          controller.abort()
        }, DEPLOYMENT_LISTING_BACKSTOP_MS)
      }),
    ]).finally(() => clearTimeout(timeout))
    if (!isSameSwitchScope(scope)) {
      forgetOwnSwitchProject(scope)
      endStaleSwitch(scope)
      return { kind: 'unchanged' }
    }
    if (outcome.kind === 'picked') {
      return finishLinkPick(scope, deploymentId, options)
    }
    forgetOwnSwitchProject(scope)
    dispatch({ type: 'switchFailed' })
    if (outcome.kind === 'timedOut') void load()
    return options.isCurrent?.() === false ? { kind: 'superseded' } : outcome
  }

  function handleSwitchError(
    err: unknown,
    scope: SwitchScope,
    options: {
      sharedCloudRefused?: boolean
      invalidateCurrentPick?: boolean
    } = {},
  ): DeploymentSwitchOutcome {
    trackProjectActionRefusedFromError(err, 'deployments')
    forgetOwnSwitchProject(scope)
    if (!isSameSwitchScope(scope)) {
      endStaleSwitch(scope)
      return DEPLOYMENT_SWITCH_CANCELED
    }
    dispatch({ type: 'switchFailed' })
    if (projectsStore.available && isDeploymentNotPermitted(err)) {
      refreshOnNotPermitted(options)
      void load()
    }
    return errorMessage(err)
  }

  function alreadyFollowingTarget(deploymentId: string | null): boolean {
    if (
      !projectsStore.available ||
      !followsWorkspace.value ||
      sawPickGone.value
    ) {
      return false
    }
    return (
      deploymentId === defaultDeploymentId.value &&
      deploymentId === pickedDeploymentId.value
    )
  }

  async function pickAndReload(
    workspaceId: string,
    deploymentId: string | null,
  ): Promise<DeploymentSwitchOutcome> {
    const scope = captureSwitchScope(workspaceId)
    if (!prepareDeploymentSwitchReload(scope.reloadProject)) {
      return DEPLOYMENT_SWITCH_CANCELED
    }
    if (alreadyFollowingTarget(deploymentId)) {
      dispatch({ type: 'switchStarted', target: deploymentId })
      return finishSwitchReload(scope, deploymentId)
    }
    dispatch({ type: 'switchStarted', target: deploymentId })
    try {
      if (deploymentId === null) {
        await workspaceApi.clearDeployment(workspaceId)
      } else {
        await workspaceApi.pickDeployment(workspaceId, {
          deployment_id: deploymentId,
        })
      }
    } catch (err) {
      return handleSwitchError(err, scope, {
        sharedCloudRefused: deploymentId === null,
        invalidateCurrentPick: deploymentId === pickedDeploymentId.value,
      })
    }
    return finishSwitchReload(scope, deploymentId)
  }

  async function followInPlace(
    workspaceId: string,
  ): Promise<DeploymentSwitchOutcome> {
    const scope = captureSwitchScope(workspaceId)
    dispatch({ type: 'switchStarted', target: pickedDeploymentId.value })
    try {
      await workspaceApi.clearDeployment(workspaceId, { follow: 'workspace' })
    } catch (err) {
      return handleSwitchError(err, scope)
    }
    if (!isSameSwitchScope(scope)) {
      endStaleSwitch(scope)
      return DEPLOYMENT_SWITCH_CANCELED
    }
    lastApplied = latestRequest
    dispatch({ type: 'followedInPlace' })
    await load()
    return null
  }

  /**
   * Drop this browser's own pick so it runs on whatever the workspace says
   * (its default deployment, or Comfy Cloud), then reload. Resolves like `pick`.
   */
  async function followWorkspace(): Promise<DeploymentSwitchOutcome> {
    const id = workspaceStore.workspaceId
    if (!id || state.value.phase !== 'ready') return null
    if (followsWorkspace.value) return null
    if (defaultDeploymentId.value === pickedDeploymentId.value) {
      return followInPlace(id)
    }
    const scope = captureSwitchScope(id)
    if (!prepareDeploymentSwitchReload(scope.reloadProject)) {
      return DEPLOYMENT_SWITCH_CANCELED
    }
    dispatch({ type: 'switchStarted', target: defaultDeploymentId.value })
    try {
      await workspaceApi.clearDeployment(id, { follow: 'workspace' })
    } catch (err) {
      return handleSwitchError(err, scope)
    }
    return finishSwitchReload(scope, defaultDeploymentId.value)
  }

  /** True when this default would change what this browser runs on. */
  function defaultMovesThisBrowser(deploymentId: string | null): boolean {
    return followsWorkspace.value && deploymentId !== pickedDeploymentId.value
  }

  async function writeWorkspaceDefault(
    workspaceId: string,
    deploymentId: string | null,
  ): Promise<void> {
    if (deploymentId === null) {
      await workspaceApi.clearDefaultDeployment(workspaceId)
      return
    }
    await workspaceApi.setDefaultDeployment(workspaceId, {
      deployment_id: deploymentId,
    })
  }

  /**
   * Set the workspace's default deployment (owner only), or clear it with null.
   * Members with no pick of their own move to it at their next boot. This
   * browser reloads only when it has no pick of its own, since only then
   * does the new default change what it runs on. Otherwise the new default
   * shows at once and the listing is refreshed to confirm it; a failed
   * refresh keeps the new default on screen, since the server has it, and a
   * listing asked for before the change is dropped when it lands.
   * Resolves to the server's refusal, or null when the default took.
   */
  async function finishNonReloadingDefault(
    scope: SwitchScope,
    deploymentId: string | null,
  ): Promise<DeploymentSwitchOutcome> {
    if (!isSameSwitchScope(scope)) {
      endStaleSwitch(scope)
      return DEPLOYMENT_SWITCH_CANCELED
    }
    lastApplied = latestRequest
    dispatch({ type: 'defaultChanged', defaultDeploymentId: deploymentId })
    await load()
    return null
  }

  async function setDefault(
    deploymentId: string | null,
  ): Promise<DeploymentSwitchOutcome> {
    const id = workspaceStore.workspaceId
    if (!id || state.value.phase !== 'ready') return null
    const recordedDefault =
      defaultDeploymentId.value ?? goneDefaultDeploymentId.value
    if (deploymentId === recordedDefault) return null
    const movesThisBrowser = defaultMovesThisBrowser(deploymentId)
    const scope = captureSwitchScope(id)
    if (
      movesThisBrowser &&
      !prepareDeploymentSwitchReload(scope.reloadProject)
    ) {
      return DEPLOYMENT_SWITCH_CANCELED
    }
    dispatch({ type: 'switchStarted', target: pickedDeploymentId.value })
    try {
      await writeWorkspaceDefault(id, deploymentId)
    } catch (err) {
      return handleSwitchError(err, scope, {
        sharedCloudRefused: false,
        invalidateCurrentPick: false,
      })
    }
    if (movesThisBrowser) return finishSwitchReload(scope, deploymentId)
    return finishNonReloadingDefault(scope, deploymentId)
  }

  return {
    state,
    deployments,
    pickedDeploymentId,
    pickedDeployment,
    goneDeployment,
    pickSource,
    defaultDeploymentId,
    goneDefaultDeploymentId,
    defaultDeployment,
    followsWorkspace,
    canSetDefault,
    isVisible,
    isSwitching,
    listingRefused,
    isDefaultProject,
    isNonDefaultProject,
    sharedCloudAllowed,
    noPickReason,
    needsPickAfterSwitch,
    awaitingProjectListing,
    bootDeployment,
    changeSinceBoot,
    unsupportedPackFor,
    switcherOpenAsks,
    load,
    loadOnce,
    reloadForProjectSwitch,
    finishProjectReconciliation,
    markNeedsPickAfterSwitch,
    notePickNotPermitted,
    followStart,
    holdStatus,
    holdStarted,
    bootOnComfyCloud,
    forgetGonePick,
    pick,
    pickTarget,
    pickFromLink,
    followWorkspace,
    setDefault,
    defaultMovesThisBrowser,
    requestSwitcherOpen,
    switcherMounts,
  }
})

async function waitForLinkCleanup(
  cleanup: NonNullable<LinkPickOptions['beforeReload']>,
): Promise<boolean> {
  const controller = new AbortController()
  let timeout: ReturnType<typeof setTimeout> | undefined
  return Promise.race([
    cleanup(controller.signal).then(
      () => true,
      () => false,
    ),
    new Promise<false>((resolve) => {
      timeout = setTimeout(() => {
        resolve(false)
        controller.abort()
      }, DEPLOYMENT_LISTING_BACKSTOP_MS)
    }),
  ]).finally(() => clearTimeout(timeout))
}

async function listingEvent(
  workspaceId: string,
  rechecks: DeploymentListingRechecks,
  retryDelaysMs: readonly number[],
  stillWanted: () => boolean,
  onFailure: (err: unknown) => void,
  onAttempt: () => void,
): Promise<DeploymentPickEvent> {
  for (let attempt = 0; ; attempt++) {
    onAttempt()
    try {
      return loadedEvent(
        await workspaceApi.listDeployments(workspaceId, rechecks),
      )
    } catch (err) {
      const retriesLeft = attempt < retryDelaysMs.length
      if (!retriesLeft || !isTransient(err) || !stillWanted()) {
        return loadFailure(err, onFailure)
      }
      await new Promise((resolve) =>
        setTimeout(resolve, retryDelaysMs[attempt]),
      )
      if (!stillWanted()) return { type: 'loadFailed' }
    }
  }
}

/**
 * A listing request that got no definite answer: no response (a network
 * error or the request timeout), a 408 or 429, or a 5xx. A failure before
 * the request (the sign-in step) is not retried.
 */
function isTransient(err: unknown): boolean {
  if (!(err instanceof WorkspaceApiError)) return false
  const { status } = err
  return (
    status === undefined || status === 408 || status === 429 || status >= 500
  )
}

function gotNoResponse(err: unknown): boolean {
  return err instanceof WorkspaceApiError && err.status === undefined
}

function isSessionRefused(err: unknown): boolean {
  return err instanceof WorkspaceApiError && err.status === 401
}

function isRefused(err: unknown): boolean {
  return (
    err instanceof WorkspaceApiError &&
    (err.status === 403 || err.status === 404)
  )
}

function loadFailure(
  err: unknown,
  onFailure: (err: unknown) => void,
): DeploymentPickEvent {
  if (isRefused(err)) return { type: 'loadRefused' }
  onFailure(err)
  return { type: 'loadFailed' }
}

function resolveNoPickReason(state: {
  sharedCloudAllowed: boolean
  hasDeployments: boolean
  needsPick: boolean
  sawPickGone: boolean
  hasPickedDeployment: boolean
}): NoPickReason | null {
  if (!state.sharedCloudAllowed && !state.hasDeployments) return 'noTargets'
  if (state.needsPick) return 'needsPick'
  if (state.sawPickGone) return 'pickGone'
  return !state.sharedCloudAllowed && !state.hasPickedDeployment
    ? 'needsPick'
    : null
}

function isDeploymentNotPermitted(err: unknown): boolean {
  return (
    err instanceof WorkspaceApiError && err.code === 'deployment_not_permitted'
  )
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
