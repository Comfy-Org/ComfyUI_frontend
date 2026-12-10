import type { ReleaseUnsupportedPack } from '@comfyorg/ingest-types'
import { zWorkspaceDeployment } from '@comfyorg/ingest-types/zod'
import type {
  DeploymentListingRechecks,
  WorkspaceDeployment
} from '@/platform/workspace/api/workspaceApi'
import { defineStore } from 'pinia'
import { computed, shallowRef, watch } from 'vue'

import { reportError } from '@comfyorg/telemetry/reportError'
import { pendingServerFact } from '@/platform/serverFacts/pendingServerFact'
import {
  DEPLOYMENT_LISTING_BACKSTOP_MS,
  DEPLOYMENT_LISTING_CACHE_MS,
  DEPLOYMENT_LISTING_RETRY_DELAYS_MS
} from '@/platform/workspace/api/deploymentListingTimeouts'
import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import {
  hasDeploymentLink,
  readDeploymentHint,
  setDeploymentHint,
  setUnconfirmedCloudHint
} from '@/platform/workspace/deploymentHint'
import type {
  DeploymentPickEvent,
  DeploymentPickSource,
  DeploymentPickState
} from '@/platform/workspace/deploymentPickState'
import {
  changeBetween,
  loadedEvent,
  reduceDeploymentPick
} from '@/platform/workspace/deploymentPickState'
import { reloadForDeploymentSwitch } from '@/platform/workspace/deploymentSwitchReload'
import type {
  HeldStatuses,
  LearnedStatus
} from '@/platform/workspace/heldDeploymentStatus'
import {
  holdStatus as withHeldStatus,
  isHeldAt,
  releaseHeldStatuses,
  withHeldStatuses,
  withoutHold
} from '@/platform/workspace/heldDeploymentStatus'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

type LinkPickOutcome =
  | { kind: 'picked' }
  | { kind: 'unchanged' }
  | { kind: 'timedOut' }
  | { kind: 'refused'; message: string }

export const useDeploymentPickStore = defineStore('deploymentPick', () => {
  const workspaceStore = useTeamWorkspaceStore()

  const state = shallowRef<DeploymentPickState>({ phase: 'idle' })

  function dispatch(event: DeploymentPickEvent) {
    state.value = reduceDeploymentPick(state.value, event)
  }

  const heldStatuses = shallowRef<HeldStatuses>(new Map())
  const deployments = computed(() =>
    'deployments' in state.value
      ? withHeldStatuses(state.value.deployments, heldStatuses.value)
      : []
  )

  function holdStatus(deploymentId: string, learned: LearnedStatus) {
    const now = Date.now()
    const isNewHold = !isHeldAt(heldStatuses.value, deploymentId, now)
    heldStatuses.value = withHeldStatus(
      heldStatuses.value,
      deploymentId,
      learned,
      now
    )
    if (!isNewHold) return
    clearTimeout(holdTimers.get(deploymentId))
    holdTimers.set(
      deploymentId,
      setTimeout(() => {
        holdTimers.delete(deploymentId)
        void load()
      }, DEPLOYMENT_LISTING_CACHE_MS)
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
      isHeldAt(heldStatuses.value, deploymentId, now)
    )
  }

  const pickedDeploymentId = computed(() =>
    'pickedDeploymentId' in state.value ? state.value.pickedDeploymentId : null
  )
  const pickedDeployment = computed(
    () =>
      deployments.value.find(
        (d) => d.deployment_id === pickedDeploymentId.value
      ) ?? null
  )
  const pickSource = computed<DeploymentPickSource | null>(() =>
    'pickSource' in state.value ? state.value.pickSource : null
  )
  const goneDefaultDeploymentId = computed(() =>
    'goneDefaultDeploymentId' in state.value
      ? state.value.goneDefaultDeploymentId
      : null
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
      : null
  )
  const defaultDeployment = computed(
    () =>
      deployments.value.find(
        (d) => d.deployment_id === defaultDeploymentId.value
      ) ?? null
  )
  const followsWorkspace = computed(() => pickSource.value !== 'browser')
  const canSetDefault = computed(() =>
    pendingServerFact(
      'BE-28181',
      workspaceStore.activeWorkspace?.role === 'owner'
    )
  )
  const isVisible = computed(() => 'deployments' in state.value)
  const isSwitching = computed(() => state.value.phase === 'switching')
  const listingRefused = shallowRef(false)
  const bootDeployment = shallowRef<WorkspaceDeployment | null | undefined>(
    undefined
  )
  const changeSinceBoot = computed(() => {
    const boot = bootDeployment.value
    if (boot === undefined || !isVisible.value) return null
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
        level: 'warning'
      })
    }
  })

  function unsupportedPackFor(
    cnrId: string
  ): ReleaseUnsupportedPack | undefined {
    const packs = unsupportedPacks.value
    return (
      packs.find((pack) => pack.registry_id === cnrId) ??
      packs.find((pack) => pack.folder === cnrId)
    )
  }
  const switcherOpenAsks = shallowRef(0)
  const switcherMounts = shallowRef(0)

  function requestSwitcherOpen() {
    switcherOpenAsks.value++
  }

  let latestRequest = 0
  let lastApplied = 0
  const reportedLoadFailures = new Set<'sentry' | 'datadogOnly'>()
  let requestBeforeStart: ReadonlyMap<string, number> = new Map()

  function load(): Promise<void> {
    return loadListing([])
  }

  function followStart(deploymentId: string) {
    requestBeforeStart = new Map(requestBeforeStart).set(
      deploymentId,
      latestRequest
    )
  }

  function forgetSettledStarts(
    request: number,
    deployments: readonly WorkspaceDeployment[]
  ) {
    requestBeforeStart = new Map(
      [...requestBeforeStart].filter(([deploymentId, beforeStart]) => {
        if (request <= beforeStart) return true
        const listed = deployments.find((d) => d.deployment_id === deploymentId)
        return listed?.can_start === false
      })
    )
  }

  async function loadListing(retryDelaysMs: readonly number[]): Promise<void> {
    const id = workspaceStore.workspaceId
    if (!id) return
    const request = ++latestRequest
    let requestedAt = Date.now()
    const event = await listingEvent(
      id,
      {
        startedDeploymentIds: [...requestBeforeStart.keys()],
        refusedDeploymentIds: openHolds(Date.now())
      },
      retryDelaysMs,
      () => workspaceStore.workspaceId === id,
      (err) => noteLoadFailure(id, err),
      () => {
        requestedAt = Date.now()
      }
    )
    const workspaceChangedMeanwhile = workspaceStore.workspaceId !== id
    if (workspaceChangedMeanwhile) return
    if (event.type === 'loaded') forgetSettledStarts(request, event.deployments)
    if (applyAnswer(id, request, event) && event.type === 'loaded') {
      heldStatuses.value = releaseHeldStatuses(
        heldStatuses.value,
        requestedAt,
        event.deployments
      )
      clearHoldTimers(heldStatuses.value)
    }
  }

  function applyAnswer(
    workspaceId: string,
    request: number,
    event: DeploymentPickEvent
  ): boolean {
    if (request <= lastApplied) {
      if (event.type === 'loaded') keepPickGone(event.gonePickedDeploymentId)
      return false
    }
    if (event.type === 'loadFailed') {
      if (request === latestRequest) dispatch(event)
      return false
    }
    lastApplied = request
    dispatch(event)
    listingRefused.value = event.type === 'loadRefused'
    if (event.type === 'loaded') noteListing(event.gonePickedDeploymentId)
    if (event.type === 'loadRefused' && bootDeployment.value === undefined) {
      bootDeployment.value = null
    }
    rememberBootTarget(workspaceId)
    return true
  }

  function noteLoadFailure(workspaceId: string, err: unknown) {
    if (
      isTransient(err) &&
      readDeploymentHint(workspaceId) === 'unknown' &&
      !hasDeploymentLink()
    ) {
      setUnconfirmedCloudHint(workspaceId)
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
        tags: { status: 401, outcome: 'denied' }
      })
    })
  }

  function rememberBootTarget(workspaceId: string) {
    setDeploymentHint(
      workspaceId,
      pickedDeployment.value?.deployment_id ?? null
    )
  }

  function reloadOnto(workspaceId: string, deploymentId: string | null) {
    setDeploymentHint(workspaceId, deploymentId)
    reloadForDeploymentSwitch(() => {
      dispatch({ type: 'switchFailed' })
      void load()
    })
  }

  function keepPickGone(gonePickedDeploymentId: string | null) {
    if (gonePickedDeploymentId !== null && pickedDeployment.value === null) {
      sawPickGone.value = true
    }
  }

  function noteListing(gonePickedDeploymentId: string | null) {
    if (gonePickedDeploymentId !== null) sawPickGone.value = true
    else if (pickedDeployment.value !== null) sawPickGone.value = false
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
      ...(datadogOnly && { sentryMode: 'never' })
    })
  }

  watch(
    isSwitching,
    (switching) => {
      if (switching) forgettingGonePick?.abort()
    },
    { flush: 'sync' }
  )

  let firstLoad: Promise<void> | null = null

  watch(
    () => workspaceStore.workspaceId,
    () => {
      dispatch({ type: 'workspaceChanged' })
      heldStatuses.value = new Map()
      clearHoldTimers(heldStatuses.value)
      forgettingGonePick?.abort()
      sawPickGone.value = false
      listingRefused.value = false
      lastApplied = latestRequest
      firstLoad = null
    },
    { flush: 'sync' }
  )

  function loadOnce(): Promise<void> {
    if (!firstLoad && workspaceStore.workspaceId) {
      firstLoad = loadListing(DEPLOYMENT_LISTING_RETRY_DELAYS_MS)
    }
    return firstLoad ?? Promise.resolve()
  }

  function bootOnComfyCloud() {
    if (bootDeployment.value === undefined) bootDeployment.value = null
  }

  async function pick(deploymentId: string | null): Promise<string | null> {
    const id = workspaceStore.workspaceId
    if (!id || state.value.phase !== 'ready') return null
    if (deploymentId === pickedDeploymentId.value) return null
    return pickAndReload(id, deploymentId)
  }

  function runsOnComfyCloud(): boolean {
    if (listingRefused.value) return true
    return isVisible.value && pickedDeploymentId.value === null
  }

  async function pickFromLink(
    deploymentId: string | null
  ): Promise<LinkPickOutcome> {
    const id = workspaceStore.workspaceId
    if (!id || state.value.phase === 'switching') return { kind: 'unchanged' }
    let timeout: ReturnType<typeof setTimeout> | undefined
    const completed = await Promise.race([
      loadOnce().then(() => true),
      new Promise<false>((resolve) => {
        timeout = setTimeout(
          () => resolve(false),
          DEPLOYMENT_LISTING_BACKSTOP_MS
        )
      })
    ]).finally(() => clearTimeout(timeout))
    if (!completed) return { kind: 'timedOut' }
    if (workspaceStore.workspaceId !== id || isSwitching.value) {
      return { kind: 'unchanged' }
    }
    const alreadyOn =
      deploymentId === null
        ? runsOnComfyCloud()
        : deploymentId === pickedDeploymentId.value
    if (alreadyOn) return { kind: 'unchanged' }
    return pickLinkAndReload(id, deploymentId)
  }

  async function pickLinkAndReload(
    workspaceId: string,
    deploymentId: string | null
  ): Promise<LinkPickOutcome> {
    dispatch({ type: 'switchStarted', target: deploymentId })
    const controller = new AbortController()
    let timeout: ReturnType<typeof setTimeout> | undefined
    const request =
      deploymentId === null
        ? workspaceApi.clearDeployment(workspaceId, {
            signal: controller.signal
          })
        : workspaceApi.pickDeployment(
            workspaceId,
            { deployment_id: deploymentId },
            controller.signal
          )
    const selection = request.then<LinkPickOutcome, LinkPickOutcome>(
      () => ({ kind: 'picked' }),
      (error: unknown) => ({ kind: 'refused', message: errorMessage(error) })
    )
    const outcome = await Promise.race([
      selection,
      new Promise<LinkPickOutcome>((resolve) => {
        timeout = setTimeout(() => {
          resolve({ kind: 'timedOut' })
          controller.abort()
        }, DEPLOYMENT_LISTING_BACKSTOP_MS)
      })
    ]).finally(() => clearTimeout(timeout))
    if (workspaceStore.workspaceId !== workspaceId) return { kind: 'unchanged' }
    if (outcome.kind === 'picked') reloadOnto(workspaceId, deploymentId)
    else dispatch({ type: 'switchFailed' })
    return outcome
  }

  async function pickAndReload(
    workspaceId: string,
    deploymentId: string | null
  ): Promise<string | null> {
    dispatch({ type: 'switchStarted', target: deploymentId })
    try {
      if (deploymentId === null) {
        await workspaceApi.clearDeployment(workspaceId)
      } else {
        await workspaceApi.pickDeployment(workspaceId, {
          deployment_id: deploymentId
        })
      }
    } catch (err) {
      dispatch({ type: 'switchFailed' })
      return errorMessage(err)
    }
    reloadOnto(workspaceId, deploymentId)
    return null
  }

  async function followInPlace(workspaceId: string): Promise<string | null> {
    dispatch({ type: 'switchStarted', target: pickedDeploymentId.value })
    try {
      await workspaceApi.clearDeployment(workspaceId, { follow: 'workspace' })
    } catch (err) {
      dispatch({ type: 'switchFailed' })
      return errorMessage(err)
    }
    lastApplied = latestRequest
    dispatch({ type: 'followedInPlace' })
    await load()
    return null
  }

  async function followWorkspace(): Promise<string | null> {
    const id = workspaceStore.workspaceId
    if (!id || state.value.phase !== 'ready') return null
    if (followsWorkspace.value) return null
    if (defaultDeploymentId.value === pickedDeploymentId.value) {
      return followInPlace(id)
    }
    dispatch({ type: 'switchStarted', target: defaultDeploymentId.value })
    try {
      await workspaceApi.clearDeployment(id, { follow: 'workspace' })
    } catch (err) {
      dispatch({ type: 'switchFailed' })
      return errorMessage(err)
    }
    reloadOnto(id, defaultDeploymentId.value)
    return null
  }

  function defaultMovesThisBrowser(deploymentId: string | null): boolean {
    return followsWorkspace.value && deploymentId !== pickedDeploymentId.value
  }

  async function setDefault(
    deploymentId: string | null
  ): Promise<string | null> {
    const id = workspaceStore.workspaceId
    if (!id || state.value.phase !== 'ready') return null
    const recordedDefault =
      defaultDeploymentId.value ?? goneDefaultDeploymentId.value
    if (deploymentId === recordedDefault) return null
    dispatch({ type: 'switchStarted', target: pickedDeploymentId.value })
    try {
      if (deploymentId === null) {
        await workspaceApi.clearDefaultDeployment(id)
      } else {
        await workspaceApi.setDefaultDeployment(id, {
          deployment_id: deploymentId
        })
      }
    } catch (err) {
      dispatch({ type: 'switchFailed' })
      return errorMessage(err)
    }
    if (defaultMovesThisBrowser(deploymentId)) {
      reloadOnto(id, deploymentId)
      return null
    }
    lastApplied = latestRequest
    dispatch({ type: 'defaultChanged', defaultDeploymentId: deploymentId })
    await load()
    return null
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
    bootDeployment,
    changeSinceBoot,
    unsupportedPackFor,
    switcherOpenAsks,
    load,
    loadOnce,
    followStart,
    holdStatus,
    holdStarted,
    bootOnComfyCloud,
    forgetGonePick,
    pick,
    pickFromLink,
    followWorkspace,
    setDefault,
    defaultMovesThisBrowser,
    requestSwitcherOpen,
    switcherMounts
  }
})

async function listingEvent(
  workspaceId: string,
  rechecks: DeploymentListingRechecks,
  retryDelaysMs: readonly number[],
  stillWanted: () => boolean,
  onFailure: (err: unknown) => void,
  onAttempt: () => void
): Promise<DeploymentPickEvent> {
  for (let attempt = 0; ; attempt++) {
    onAttempt()
    try {
      return loadedEvent(
        await workspaceApi.listDeployments(workspaceId, rechecks)
      )
    } catch (err) {
      const retriesLeft = attempt < retryDelaysMs.length
      if (!retriesLeft || !isTransient(err) || !stillWanted()) {
        return loadFailure(err, onFailure)
      }
      await new Promise((resolve) =>
        setTimeout(resolve, retryDelaysMs[attempt])
      )
      if (!stillWanted()) return { type: 'loadFailed' }
    }
  }
}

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
  onFailure: (err: unknown) => void
): DeploymentPickEvent {
  if (isRefused(err)) return { type: 'loadRefused' }
  onFailure(err)
  return { type: 'loadFailed' }
}

function errorMessage(err: unknown): string {
  return err instanceof Error ? err.message : String(err)
}
