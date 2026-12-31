import { reportError } from '@comfyorg/telemetry/reportError'
import { defineStore } from 'pinia'
import { computed, ref, shallowRef, watch } from 'vue'

import {
  safeLocalStorage,
  safeSessionStorage,
} from '@/base/storage/safeStorage'
import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useCurrentUserAccess } from '@/platform/auth/currentUserAccess'
import {
  desktopHostUser,
  isDesktopHostSignedIn,
  requestDesktopHostWorkspaceSwitch,
} from '@/platform/auth/desktopHost/desktopHostSession'
import { ensureSessionCookie } from '@/platform/auth/session/sessionCookieAccess'
import { SessionRevokedError } from '@/platform/auth/session/sessionRevokedError'
import { trackSsoWorkspaceLanded } from '@/platform/auth/sso/ssoTelemetry'
import {
  isWorkspaceSelectionDenied,
  WorkspaceAuthError,
} from '@/platform/auth/workspace/workspaceAuthError'
import { useWorkspaceAuthStore } from '@/platform/auth/workspace/workspaceAuthStore'
import { reloadPreservingSafeExtensionBoot } from '@/platform/customNodes/safeExtensionBoot'
import { isCloud } from '@/platform/distribution/types'
import { clearPreservedQuery } from '@/platform/navigation/preservedQueryManager'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'
import {
  NoWorkspaceAccessError,
  WorkspaceApiError,
  isAccountScheduledForDeletion,
} from '@/platform/remote/ingest/ingestApiError'
import {
  clearWorkflowRestoreState,
  prepareWorkflowWorkspaceTransition,
} from '@/platform/workflow/persistence/base/storageIO'
import { projectsApi } from '@/platform/workspace/api/projectsApi'
import type {
  CurrentWorkspaceResponse,
  ListMembersParams,
  ListWorkspacesResponse,
  Member,
  PendingInvite as ApiPendingInvite,
  WorkspaceWithRole,
} from '@/platform/workspace/api/workspaceApi'
import { workspaceApi } from '@/platform/workspace/api/workspaceApi'
import {
  OpenCloudSsoChoiceRequired,
  readOpenCloudLaunch,
} from '@/platform/workspace/openCloudLaunch'
import { provideTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStoreAccess'
import { WORKSPACE_STORAGE_KEYS } from '@/platform/workspace/workspaceConstants'

export interface WorkspaceMember {
  id: string
  name: string
  email: string
  joinDate: Date
  role: 'owner' | 'member'
  isOriginalOwner: boolean
  workspaceAdmin?: boolean
  canGrantWorkspaceAdmin?: boolean
  canChangeRole?: boolean
  canRemove?: boolean
  creditsUsedThisMonth?: number
  monthlyCreditLimit?: number | null
}

type SetWorkspaceAdminOutcome =
  | { ok: true; member: WorkspaceMember }
  | { ok: false; failure: 'no-workspace' | 'request-failed' }

export interface WorkspacePendingInvite {
  id: string
  email: string
  inviteDate: Date
  expiryDate: Date
  /**
   * Invite token for building shareable invite links.
   * Absent/empty for expired invites (the backend omits it).
   */
  token?: string
}

interface WorkspaceState extends WorkspaceWithRole {
  members: WorkspaceMember[]
  membersLoaded: boolean
  totalMembers?: number
  pendingInvites: WorkspacePendingInvite[]
  pendingInvitesLoaded: boolean
}

type InitState = 'uninitialized' | 'loading' | 'ready' | 'error'
interface OpenCloudRecovery {
  targetId: string | null
  refusals: Map<string, WorkspaceAuthError>
}

type BootWorkspaceSelection =
  | { ok: true; workspaceId: string }
  | { ok: false; error: unknown }

function mapApiMemberToWorkspaceMember(member: Member): WorkspaceMember {
  return {
    id: member.id,
    name: member.name,
    email: member.email,
    joinDate: new Date(member.joined_at),
    role: member.role,
    isOriginalOwner: member.is_original_owner,
    workspaceAdmin: member.workspace_admin ?? false,
    canGrantWorkspaceAdmin:
      member.capabilities?.can_grant_workspace_admin === true,
    canChangeRole: member.capabilities?.can_change_role === true,
    canRemove: member.capabilities?.can_remove === true,
    creditsUsedThisMonth: member.credits_used_this_month,
    monthlyCreditLimit: member.monthly_credit_limit,
  }
}

function mapApiInviteToPendingInvite(
  invite: ApiPendingInvite,
): WorkspacePendingInvite {
  return {
    id: invite.id,
    email: invite.email,
    inviteDate: new Date(invite.invited_at),
    expiryDate: new Date(invite.expires_at),
    token: invite.token,
  }
}

function createWorkspaceState(workspace: WorkspaceWithRole): WorkspaceState {
  return {
    ...workspace,
    members: [],
    membersLoaded: false,
    pendingInvites: [],
    pendingInvitesLoaded: false,
  }
}

/**
 * Builds workspace state from GET /api/workspaces/current — the single
 * workspace bound to an API-key credential. The response carries no
 * membership timestamps (only sortWorkspaces reads them, and a one-entry list
 * never sorts) and may omit role, which fails closed to member so owner-only
 * billing actions stay hidden rather than 403 on click.
 */
function createWorkspaceStateFromCredential(
  current: CurrentWorkspaceResponse,
): WorkspaceState {
  return createWorkspaceState({
    id: current.id,
    name: current.name,
    type: current.type,
    role: current.role ?? 'member',
    created_at: '',
    joined_at: '',
  })
}

export function sortWorkspaces<T extends WorkspaceWithRole>(list: T[]): T[] {
  return [...list].sort((a, b) => {
    if (a.type === 'personal') return -1
    if (b.type === 'personal') return 1
    const dateA = a.role === 'owner' ? a.created_at : a.joined_at
    const dateB = b.role === 'owner' ? b.created_at : b.joined_at
    return dateA.localeCompare(dateB)
  })
}

function getLastWorkspaceId(): string | null {
  return safeLocalStorage.getItem(WORKSPACE_STORAGE_KEYS.LAST_WORKSPACE_ID)
}

function setLastWorkspaceId(workspaceId: string): void {
  const result = safeLocalStorage.setItem(
    WORKSPACE_STORAGE_KEYS.LAST_WORKSPACE_ID,
    workspaceId,
  )
  if (result !== 'ok') {
    console.warn('Failed to persist last workspace ID to localStorage')
  }
}

/** The workspace a switch reloads into, read once by the next initialization. */
function setSwitchTargetId(workspaceId: string): void {
  const result = safeSessionStorage.setItem(
    WORKSPACE_STORAGE_KEYS.SWITCH_TARGET_ID,
    workspaceId,
  )
  if (result !== 'ok' || !safeSessionStorage.isPersistent) {
    console.warn('Failed to persist the workspace switch target')
  }
}

function takeSwitchTargetId(): string | null {
  const id = safeSessionStorage.getItem(WORKSPACE_STORAGE_KEYS.SWITCH_TARGET_ID)
  if (!safeSessionStorage.remove(WORKSPACE_STORAGE_KEYS.SWITCH_TARGET_ID).ok)
    return null
  return id
}

function clearLastWorkspaceId(): void {
  if (!safeLocalStorage.remove(WORKSPACE_STORAGE_KEYS.LAST_WORKSPACE_ID).ok) {
    console.warn('Failed to clear last workspace ID from localStorage')
  }
}

/** An ingest deployed before `can_create_workspace` omits it; only an explicit false refuses. */
type ListedWorkspaces = Omit<ListWorkspacesResponse, 'can_create_workspace'> &
  Partial<Pick<ListWorkspacesResponse, 'can_create_workspace'>> & {
    /** The SSO organization's workspace a sign-in opens (cloud#12614). */
    default_workspace_id?: string
  }

type CreationDeniedReason = NonNullable<
  NonNullable<ListWorkspacesResponse['denied_reasons']>['can_create_workspace']
>

const CREATION_DENIED_REASONS: Record<CreationDeniedReason, true> = {
  organization_managed: true,
  owned_workspace_limit: true,
}

function isCreationDeniedReason(
  reason: string,
): reason is CreationDeniedReason {
  return Object.hasOwn(CREATION_DENIED_REASONS, reason)
}

function parseCreationDeniedReason(
  reason: string | undefined,
): CreationDeniedReason | undefined {
  return reason !== undefined && isCreationDeniedReason(reason)
    ? reason
    : undefined
}

function reportSsoLanding(
  { default_workspace_id }: ListedWorkspaces,
  workspaceId: string,
): void {
  trackSsoWorkspaceLanded(
    !!default_workspace_id && workspaceId === default_workspace_id,
  )
}

const MAX_INIT_RETRIES = 3
const BASE_RETRY_DELAY_MS = 1000
const MAX_UNREACHABLE_RETRY_DELAY_MS = 5 * 60 * 1000
const TEMPORARY_REFUSAL_STATUSES: ReadonlySet<number> = new Set([408, 429])
const INIT_READ_WITHOUT_STATUS_RETRY = { skipStatusRetry: true }

const MAX_SESSION_REVOKED_RETRIES = 1

function initRetryDelay(
  error: unknown,
  attempt: number,
  maxRetries: number,
  sessionRevokedRetries: number,
): number | null {
  if (attempt >= maxRetries) return null
  if (isAccountScheduledForDeletion(error)) return null
  if (!(error instanceof SessionRevokedError)) {
    return BASE_RETRY_DELAY_MS * Math.pow(2, attempt)
  }
  if (error.code === 'TOKEN_REVOKED') return null
  if (sessionRevokedRetries >= MAX_SESSION_REVOKED_RETRIES) return null
  return BASE_RETRY_DELAY_MS
}

function isMissingAuthHeader(error: unknown): boolean {
  return error instanceof Error && error.name === 'AuthStoreError'
}

function isWorkspaceListUnreachable(error: unknown): boolean {
  if (isMissingAuthHeader(error)) return true
  return (
    error instanceof WorkspaceApiError &&
    !(error instanceof NoWorkspaceAccessError) &&
    (error.status === undefined ||
      error.status >= 500 ||
      TEMPORARY_REFUSAL_STATUSES.has(error.status))
  )
}

function unreachableRetryDelay(retriesSoFar: number): number {
  return Math.min(
    BASE_RETRY_DELAY_MS * Math.pow(2, MAX_INIT_RETRIES + retriesSoFar),
    MAX_UNREACHABLE_RETRY_DELAY_MS,
  )
}

export const useTeamWorkspaceStore = defineStore('teamWorkspace', () => {
  const { flags } = useFeatureFlags()
  const initState = ref<InitState>('uninitialized')
  const workspaces = shallowRef<WorkspaceState[]>([])
  const mutableActiveWorkspaceId = ref<string | null>(null)
  const activeWorkspaceId = computed(() => mutableActiveWorkspaceId.value)
  const error = ref<Error | null>(null)

  const isCreating = ref(false)
  const isDeleting = ref(false)
  const isSwitching = ref(false)
  const isFetchingWorkspaces = ref(false)
  const mutableWorkspaceTransitionGeneration = ref(0)
  const workspaceTransitionGeneration = computed(
    () => mutableWorkspaceTransitionGeneration.value,
  )
  const identityGeneration = ref(0)
  let initializationPromise: Promise<void> | null = null
  let openCloudRecovery: OpenCloudRecovery | null = null
  let hostChangedWhileLoading = false
  let unreachableRetryTimer: ReturnType<typeof setTimeout> | undefined
  let unreachableRetries = 0
  let pendingWorkspaceSwitch: Promise<false | void> | null = null

  function isStaleIdentity(generation: number): boolean {
    return generation !== identityGeneration.value
  }

  function isStaleWorkspace(generation: number, workspaceId: string): boolean {
    return (
      isStaleIdentity(generation) || activeWorkspaceId.value !== workspaceId
    )
  }

  const activeWorkspace = computed(
    () =>
      workspaces.value.find((w) => w.id === activeWorkspaceId.value) ?? null,
  )

  const personalWorkspace = computed(
    () => workspaces.value.find((w) => w.type === 'personal') ?? null,
  )

  const isInPersonalWorkspace = computed(
    () => activeWorkspace.value?.type === 'personal',
  )

  const sharedWorkspaces = computed(() =>
    workspaces.value.filter((w) => w.type !== 'personal'),
  )

  const serverRefusesCreation = ref(false)
  const creationDeniedReason = ref<CreationDeniedReason>()
  const maxOwnedWorkspaces = ref<number>()

  const canCreateWorkspace = computed(() => !serverRefusesCreation.value)

  const createWorkspaceRefusal = computed<
    CreationDeniedReason | 'unknown' | null
  >(() =>
    serverRefusesCreation.value
      ? (creationDeniedReason.value ?? 'unknown')
      : null,
  )

  function applyWorkspaceList(response: ListedWorkspaces): void {
    workspaces.value = sortWorkspaces(
      response.workspaces.map(createWorkspaceState),
    )
    serverRefusesCreation.value = response.can_create_workspace === false
    creationDeniedReason.value = parseCreationDeniedReason(
      response.denied_reasons?.can_create_workspace,
    )
    maxOwnedWorkspaces.value = response.max_owned_workspaces
  }

  const members = computed<WorkspaceMember[]>(
    () => activeWorkspace.value?.members ?? [],
  )

  const membersLoaded = computed(
    () => activeWorkspace.value?.membersLoaded ?? false,
  )

  // The active workspace's original owner (creator). Prefers the
  // `is_original_owner` flag; without it, falls back to the earliest-joined
  // owner — never a plain member, who must stay role-changeable.
  const originalOwnerId = computed<string | null>(() => {
    const flagged = members.value.find((m) => m.isOriginalOwner)
    if (flagged) return flagged.id
    const owners = members.value.filter((m) => m.role === 'owner')
    if (owners.length === 0) return null
    return owners.reduce((earliest, m) =>
      m.joinDate < earliest.joinDate ? m : earliest,
    ).id
  })

  const pendingInvites = computed<WorkspacePendingInvite[]>(
    () => activeWorkspace.value?.pendingInvites ?? [],
  )

  const pendingInvitesLoaded = computed(
    () => activeWorkspace.value?.pendingInvitesLoaded ?? false,
  )

  const workspaceId = computed(() => activeWorkspace.value?.id ?? null)

  const workspaceName = computed(() => activeWorkspace.value?.name ?? '')

  function updateWorkspace(
    workspaceId: string,
    updates: Partial<WorkspaceState>,
  ) {
    const index = workspaces.value.findIndex((w) => w.id === workspaceId)
    if (index === -1) return

    const current = workspaces.value[index]
    const updated = { ...current, ...updates }
    workspaces.value = [
      ...workspaces.value.slice(0, index),
      updated,
      ...workspaces.value.slice(index + 1),
    ]
  }

  function updateActiveWorkspace(updates: Partial<WorkspaceState>) {
    if (!activeWorkspaceId.value) return
    updateWorkspace(activeWorkspaceId.value, updates)
  }

  function requiresWorkspaceSso(error: unknown): boolean {
    return (
      flags.ssoEnabled &&
      error instanceof WorkspaceAuthError &&
      error.code === 'SSO_REQUIRED'
    )
  }

  function canSkipRefusedWorkspace(
    error: unknown,
    isFallback: boolean,
  ): error is WorkspaceAuthError {
    return (
      error instanceof WorkspaceAuthError &&
      isWorkspaceSelectionDenied(error.code) &&
      (isFallback || !requiresWorkspaceSso(error))
    )
  }

  async function selectBootWorkspace(
    preferredIds: readonly (string | null | undefined)[],
    recovery: OpenCloudRecovery | null,
    generation: number,
  ): Promise<BootWorkspaceSelection> {
    const listedIds = new Set(workspaces.value.map((workspace) => workspace.id))
    const candidates = new Set([...preferredIds, ...listedIds])
    const workspaceAuthStore = useWorkspaceAuthStore()
    for (const id of candidates) {
      if (isStaleIdentity(generation)) break
      if (!id || !listedIds.has(id) || recovery?.refusals.has(id)) continue
      const isFallback = recovery !== null && id !== recovery.targetId
      try {
        if (isFallback) {
          await workspaceAuthStore.switchWorkspace(id, {
            suppressSsoPrompt: true,
          })
        } else {
          await workspaceAuthStore.switchWorkspace(id)
        }
        return { ok: true, workspaceId: id }
      } catch (error) {
        if (!recovery || !canSkipRefusedWorkspace(error, isFallback)) {
          return { ok: false, error }
        }
        recovery.refusals.set(id, error)
      }
    }
    const canChooseSsoWorkspace = workspaces.value.some(({ id }) =>
      requiresWorkspaceSso(recovery?.refusals.get(id)),
    )
    return {
      ok: false,
      error: canChooseSsoWorkspace
        ? new OpenCloudSsoChoiceRequired()
        : new NoWorkspaceAccessError('No workspaces available'),
    }
  }

  async function performInitialization(maxRetries: number): Promise<void> {
    const generation = identityGeneration.value
    initState.value = 'loading'
    isFetchingWorkspaces.value = true
    error.value = null

    const workspaceAuthStore = useWorkspaceAuthStore()
    const isApiKeySession = useCurrentUserAccess().isApiKeyLogin.value
    const storedSwitchTargetId = takeSwitchTargetId()
    const launch = isCloud
      ? readOpenCloudLaunch(globalThis.location.href)
      : null
    if (
      launch &&
      (!storedSwitchTargetId || launch.targetId === storedSwitchTargetId)
    ) {
      if (
        !openCloudRecovery ||
        openCloudRecovery.targetId !== launch.targetId
      ) {
        openCloudRecovery = { targetId: launch.targetId, refusals: new Map() }
      }
    } else {
      openCloudRecovery = null
    }
    const tabWorkspaceId = workspaceAuthStore.bootTabWorkspaceId

    let sessionRevokedRetries = 0
    for (let attempt = 0; attempt <= maxRetries; attempt++) {
      let failure: unknown
      try {
        if (isDesktopHostSignedIn()) {
          const response = await workspaceApi.list(
            INIT_READ_WITHOUT_STATUS_RETRY,
          )
          if (isStaleIdentity(generation)) return
          applyWorkspaceList(response)
          const hostWorkspaceId = desktopHostUser.value?.workspaceId
          if (!workspaces.value.some((w) => w.id === hostWorkspaceId)) {
            throw new NoWorkspaceAccessError('Desktop workspace not available')
          }
          mutableActiveWorkspaceId.value = hostWorkspaceId ?? null
          initState.value = 'ready'
          isFetchingWorkspaces.value = false
          return
        }

        if (isApiKeySession) {
          const current = await workspaceApi.getCurrentWorkspace(
            INIT_READ_WITHOUT_STATUS_RETRY,
          )
          if (isStaleIdentity(generation)) return
          workspaces.value = [createWorkspaceStateFromCredential(current)]
          mutableActiveWorkspaceId.value = current.id
          initState.value = 'ready'
          isFetchingWorkspaces.value = false
          return
        }

        await ensureSessionCookie()
        if (isStaleIdentity(generation)) return

        const sessionWorkspace = workspaceAuthStore.initializeFromSession()
          ? workspaceAuthStore.currentWorkspace
          : null
        const response: ListedWorkspaces = await workspaceApi.list(
          INIT_READ_WITHOUT_STATUS_RETRY,
        )
        if (isStaleIdentity(generation)) return
        applyWorkspaceList(response)

        if (sessionWorkspace) {
          if (!workspaces.value.length) {
            throw new NoWorkspaceAccessError('No workspaces available')
          }
          if (workspaces.value.some((w) => w.id === sessionWorkspace.id)) {
            mutableActiveWorkspaceId.value = sessionWorkspace.id
            reportSsoLanding(response, sessionWorkspace.id)
            initState.value = 'ready'
            isFetchingWorkspaces.value = false
            return
          }
          if (isCloud) clearWorkflowRestoreState()
          workspaceAuthStore.clearWorkspaceContext()
        }

        const preferredIds = sessionWorkspace
          ? [
              openCloudRecovery?.targetId,
              workspaces.value.find((w) => w.type === 'personal')?.id,
            ]
          : [
              storedSwitchTargetId ?? openCloudRecovery?.targetId,
              tabWorkspaceId,
              response.default_workspace_id,
              getLastWorkspaceId(),
            ]
        const selection = await selectBootWorkspace(
          preferredIds,
          openCloudRecovery,
          generation,
        )

        if (isStaleIdentity(generation)) return
        if (selection.ok) {
          const targetWorkspaceId = selection.workspaceId
          mutableActiveWorkspaceId.value = targetWorkspaceId
          setLastWorkspaceId(targetWorkspaceId)
          reportSsoLanding(response, targetWorkspaceId)

          initState.value = 'ready'
          isFetchingWorkspaces.value = false
          return
        }
        failure = selection.error
      } catch (caught) {
        failure = caught
      }

      if (isStaleIdentity(generation)) return
      const isNoWorkspacesError =
        failure instanceof NoWorkspaceAccessError &&
        (failure.status === undefined || flags.ssoEnabled)
      const isPermanentCredentialError =
        isApiKeySession &&
        failure instanceof WorkspaceApiError &&
        failure.status !== undefined &&
        failure.status >= 400 &&
        failure.status < 500 &&
        failure.status !== 408 &&
        failure.status !== 429

      const delay = initRetryDelay(
        failure,
        attempt,
        maxRetries,
        sessionRevokedRetries,
      )
      if (
        isNoWorkspacesError ||
        isPermanentCredentialError ||
        requiresWorkspaceSso(failure) ||
        delay === null
      ) {
        error.value =
          failure instanceof Error ? failure : new Error('Unknown error')
        initState.value = 'error'
        isFetchingWorkspaces.value = false
        throw failure
      }

      if (failure instanceof SessionRevokedError) sessionRevokedRetries++
      const errorMessage =
        failure instanceof Error ? failure.message : String(failure)
      console.warn(
        `[teamWorkspaceStore] Init failed (attempt ${attempt + 1}/${maxRetries + 1}), retrying in ${delay}ms: ${errorMessage}`,
      )
      await new Promise((resolve) => setTimeout(resolve, delay))
      if (isStaleIdentity(generation)) return
    }

    if (isStaleIdentity(generation)) return
    isFetchingWorkspaces.value = false
  }

  function wasOpenCloudWorkspaceRefused(id: string): boolean {
    return openCloudRecovery?.refusals.has(id) ?? false
  }

  function clearOpenCloudRecovery(): void {
    openCloudRecovery = null
  }

  function cancelUnreachableRetry(): void {
    clearTimeout(unreachableRetryTimer)
    unreachableRetryTimer = undefined
  }

  function scheduleUnreachableRetry(failure: unknown): void {
    if (
      isCloud ||
      !isDesktopHostSignedIn() ||
      !isWorkspaceListUnreachable(failure)
    ) {
      unreachableRetries = 0
      return
    }
    if (unreachableRetries === 0) {
      reportError(failure, {
        errorType: 'error_loading_workspaces_retrying_until_reachable',
        surface: 'workspace',
      })
    }
    const delay = unreachableRetryDelay(unreachableRetries)
    unreachableRetries++
    console.warn(
      `[teamWorkspaceStore] Workspaces unreachable, loading again in ${delay}ms`,
    )
    unreachableRetryTimer = setTimeout(() => {
      unreachableRetryTimer = undefined
      startInitialization(0).catch(() => undefined)
    }, delay)
  }

  function startInitialization(maxRetries: number): Promise<void> {
    if (initializationPromise) return initializationPromise
    if (initState.value !== 'uninitialized' && initState.value !== 'error') {
      return Promise.resolve()
    }

    cancelUnreachableRetry()
    const promise = performInitialization(maxRetries)
    initializationPromise = promise
    void promise.then(
      () => {
        if (initializationPromise !== promise) return
        initializationPromise = null
        hostChangedWhileLoading = false
      },
      (failure: unknown) => {
        if (initializationPromise !== promise) return
        initializationPromise = null
        if (!retryIfHostChangedWhileLoading()) {
          scheduleUnreachableRetry(failure)
        }
      },
    )
    return promise
  }

  /**
   * Loads the workspaces and picks the active one, retrying transient failures.
   * On a Desktop host page, a server, network or missing-credential failure keeps retrying until the list loads.
   */
  function initialize(): Promise<void> {
    return startInitialization(MAX_INIT_RETRIES)
  }

  /**
   * Re-fetch workspaces from API without changing active workspace.
   */
  async function refreshWorkspaces(): Promise<void> {
    const generation = identityGeneration.value
    isFetchingWorkspaces.value = true
    try {
      const response = await workspaceApi.list()
      if (isStaleIdentity(generation)) return
      applyWorkspaceList(response)
    } finally {
      if (!isStaleIdentity(generation)) {
        isFetchingWorkspaces.value = false
      }
    }
  }

  /** Returns whether the revoked workspace was handled, with or without reload. */
  function forgetRevokedActiveWorkspace(workspaceId: string): boolean {
    if (activeWorkspaceId.value !== workspaceId) return false

    const revoked = workspaces.value.find((w) => w.id === workspaceId)
    if (revoked?.type === 'personal') return true

    if (!isCloud) {
      const personal = workspaces.value.find((w) => w.type === 'personal')
      workspaces.value = workspaces.value.filter((w) => w.id !== workspaceId)
      mutableActiveWorkspaceId.value = personal?.id ?? null
      if (personal) {
        setLastWorkspaceId(personal.id)
      } else {
        clearLastWorkspaceId()
      }
      return true
    }

    prepareWorkflowWorkspaceTransition()
    clearLastWorkspaceId()
    window.location.reload()
    return true
  }

  function finishWorkspaceSwitch(transition: number): void {
    if (transition === mutableWorkspaceTransitionGeneration.value)
      isSwitching.value = false
  }

  async function executeWorkspaceSwitch(
    workspaceId: string,
    isCurrent?: () => boolean,
  ): Promise<false | void> {
    const generation = identityGeneration.value
    const workspaceAuthStore = useWorkspaceAuthStore()

    const transition = ++mutableWorkspaceTransitionGeneration.value
    isSwitching.value = true

    try {
      let workspace = workspaces.value.find((w) => w.id === workspaceId)
      if (!workspace) {
        await refreshWorkspaces()
        workspace = workspaces.value.find((w) => w.id === workspaceId)
      }

      if (isStaleIdentity(generation)) return
      if (isCurrent?.() === false) {
        finishWorkspaceSwitch(transition)
        return false
      }
      if (!workspace) throw new Error('Workspace not found or access denied')

      if (!isCloud) {
        const switched = isDesktopHostSignedIn()
          ? await requestDesktopHostWorkspaceSwitch(workspaceId)
          : await workspaceAuthStore
              .switchWorkspace(workspaceId)
              .then(
                () => workspaceAuthStore.currentWorkspace?.id === workspaceId,
              )
        if (isStaleIdentity(generation)) return
        if (!switched) {
          throw new Error('Workspace authentication did not switch')
        }
        mutableActiveWorkspaceId.value = workspaceId
        setLastWorkspaceId(workspaceId)
        isSwitching.value = false
        return
      }

      prepareWorkflowWorkspaceTransition()
      workspaceAuthStore.clearWorkspaceContext()
      setLastWorkspaceId(workspaceId)
      setSwitchTargetId(workspaceId)

      reloadPreservingSafeExtensionBoot()
    } catch (e) {
      finishWorkspaceSwitch(transition)
      if (isCurrent?.() === false) return false
      throw e
    }
  }

  async function switchWorkspace(
    workspaceId: string,
    isCurrent?: () => boolean,
  ): Promise<boolean> {
    if (isCurrent?.() === false) return false
    if (!isCloud && isSwitching.value) {
      console.error('Workspace switch already in progress')
      return false
    }
    if (workspaceId === activeWorkspaceId.value) return true

    const generation = identityGeneration.value
    const workspaceSwitch = executeWorkspaceSwitch(workspaceId, isCurrent)
    pendingWorkspaceSwitch = workspaceSwitch
    try {
      return (await workspaceSwitch) !== false && !isStaleIdentity(generation)
    } finally {
      if (pendingWorkspaceSwitch === workspaceSwitch) {
        pendingWorkspaceSwitch = null
      }
    }
  }

  function waitForWorkspaceSwitch(): Promise<void> {
    return pendingWorkspaceSwitch?.then(() => undefined) ?? Promise.resolve()
  }

  /**
   * Create a new workspace and switch to it.
   */
  async function createWorkspace(name: string): Promise<WorkspaceState> {
    const generation = identityGeneration.value
    const workspaceAuthStore = useWorkspaceAuthStore()

    isCreating.value = true

    try {
      const newWorkspace = await workspaceApi.create({ name })
      const workspaceState = createWorkspaceState(newWorkspace)
      if (isStaleIdentity(generation)) return workspaceState

      // Add to local list
      workspaces.value = [...workspaces.value, workspaceState]

      // Clear context and switch to new workspace
      prepareWorkflowWorkspaceTransition()
      workspaceAuthStore.clearWorkspaceContext()
      // Clear any preserved invite query to prevent stale invites from being
      // processed after the reload (prevents owner adding themselves as member)
      clearPreservedQuery(PRESERVED_QUERY_NAMESPACES.INVITE)
      setLastWorkspaceId(newWorkspace.id)
      window.location.reload()

      // Code after this won't run (page reloads)
      return workspaceState
    } catch (e) {
      if (!isStaleIdentity(generation)) {
        isCreating.value = false
      }
      throw e
    }
  }

  /**
   * Delete a workspace.
   * If deleting active workspace, switches to personal.
   */
  async function deleteWorkspace(workspaceId?: string): Promise<void> {
    const generation = identityGeneration.value
    const targetId = workspaceId ?? activeWorkspaceId.value
    if (!targetId) throw new Error('No workspace to delete')

    const workspace = workspaces.value.find((w) => w.id === targetId)
    if (!workspace) throw new Error('Workspace not found')
    if (workspace.type === 'personal') {
      throw new Error('Cannot delete personal workspace')
    }

    const workspaceAuthStore = useWorkspaceAuthStore()

    isDeleting.value = true

    try {
      await workspaceApi.delete(targetId)
      if (isStaleIdentity(generation)) return

      if (targetId === activeWorkspaceId.value) {
        // Sorted personal-first, so this is personal or the next team.
        const fallback = workspaces.value.find((w) => w.id !== targetId)
        prepareWorkflowWorkspaceTransition()
        workspaceAuthStore.clearWorkspaceContext()
        if (fallback) setLastWorkspaceId(fallback.id)
        else clearLastWorkspaceId()
        window.location.reload()
        // Code after this won't run (page reloads)
      } else {
        // Deleted non-active workspace - just update local list
        workspaces.value = workspaces.value.filter((w) => w.id !== targetId)
        isDeleting.value = false
      }
    } catch (e) {
      if (!isStaleIdentity(generation)) {
        isDeleting.value = false
      }
      throw e
    }
  }

  /**
   * Rename a workspace. No reload needed.
   */
  async function renameWorkspace(
    workspaceId: string,
    newName: string,
  ): Promise<void> {
    const generation = identityGeneration.value
    const updated = await workspaceApi.update(workspaceId, { name: newName })
    if (isStaleIdentity(generation)) return
    updateWorkspace(workspaceId, { name: updated.name })
  }

  /**
   * Update workspace name (convenience for current workspace).
   */
  async function updateWorkspaceName(name: string): Promise<void> {
    if (!activeWorkspaceId.value) {
      throw new Error('No active workspace')
    }
    await renameWorkspace(activeWorkspaceId.value, name)
  }

  async function leaveWorkspace(): Promise<void> {
    const generation = identityGeneration.value
    const current = activeWorkspace.value
    if (!current) throw new Error('No active workspace')

    const workspaceAuthStore = useWorkspaceAuthStore()

    await workspaceApi.leave()
    if (isStaleIdentity(generation)) return

    const personal = workspaces.value.find(
      (workspace) =>
        workspace.type === 'personal' && workspace.id !== current.id,
    )
    prepareWorkflowWorkspaceTransition()
    workspaceAuthStore.clearWorkspaceContext()
    if (personal) {
      setLastWorkspaceId(personal.id)
    } else {
      clearLastWorkspaceId()
    }
    window.location.reload()
    // Code after this won't run (page reloads)
  }

  let latestMembersRequest = 0

  /**
   * Fetch members for the current workspace.
   */
  async function fetchMembers(
    params: ListMembersParams = {},
  ): Promise<WorkspaceMember[]> {
    const request = ++latestMembersRequest
    const generation = identityGeneration.value
    const workspaceId = activeWorkspaceId.value
    if (!workspaceId) return []

    const response = await workspaceApi.listMembers({
      ...params,
      limit: params.limit ?? 100,
    })
    const members = response.members.map(mapApiMemberToWorkspaceMember)
    if (
      request === latestMembersRequest &&
      !isStaleWorkspace(generation, workspaceId)
    ) {
      updateWorkspace(workspaceId, {
        members,
        membersLoaded: true,
        totalMembers: response.pagination.total,
      })
    }
    return members
  }

  // Tracks which workspaces have already loaded their members so the
  // lifecycle gate resolves without redundant or duplicate fetches.
  const loadedMemberWorkspaceIds = new Set<string>()
  let inFlightMembersRequest: {
    generation: number
    workspaceId: string
  } | null = null

  /**
   * Load the active workspace's members once. No-ops for already-loaded
   * workspaces and dedupes concurrent calls. A failed request is logged and
   * leaves the workspace unloaded so a later call retries.
   */
  async function ensureMembersLoaded(): Promise<void> {
    const workspaceId = activeWorkspaceId.value
    const generation = identityGeneration.value
    if (!workspaceId) return
    if (loadedMemberWorkspaceIds.has(workspaceId)) return
    if (
      inFlightMembersRequest?.generation === generation &&
      inFlightMembersRequest.workspaceId === workspaceId
    ) {
      return
    }

    const request = { generation, workspaceId }
    inFlightMembersRequest = request
    try {
      await fetchMembers()
      if (
        !isStaleWorkspace(generation, workspaceId) &&
        activeWorkspace.value?.membersLoaded
      ) {
        loadedMemberWorkspaceIds.add(workspaceId)
      }
    } catch (e) {
      if (!isStaleIdentity(generation)) {
        console.error('Failed to load workspace members', e)
      }
    } finally {
      if (inFlightMembersRequest === request) {
        inFlightMembersRequest = null
      }
    }
  }

  /**
   * Remove a member from the current workspace.
   */
  async function removeMember(userId: string): Promise<void> {
    const generation = identityGeneration.value
    const workspaceId = activeWorkspaceId.value
    if (!workspaceId) return

    await workspaceApi.removeMember(userId)
    if (isStaleWorkspace(generation, workspaceId)) {
      return
    }
    const current = workspaces.value.find((w) => w.id === workspaceId)
    if (current) {
      updateWorkspace(workspaceId, {
        members: current.members.filter((m) => m.id !== userId),
        totalMembers:
          current.totalMembers === undefined
            ? undefined
            : Math.max(0, current.totalMembers - 1),
      })
    }
  }

  /**
   * Change a member's role in the current workspace.
   */
  async function changeMemberRole(
    userId: string,
    role: WorkspaceMember['role'],
  ): Promise<void> {
    const generation = identityGeneration.value
    const workspaceId = activeWorkspaceId.value
    if (!workspaceId) return
    if (
      activeWorkspace.value?.type === 'personal' &&
      userId === originalOwnerId.value
    ) {
      throw new Error("Cannot change the workspace creator's role")
    }
    // Only the role changes; merge it onto the existing row rather than trusting
    // the PATCH response to echo a full Member (a 204/partial body would
    // otherwise drop joined_at / is_original_owner).
    await workspaceApi.updateMemberRole(userId, role)
    if (isStaleWorkspace(generation, workspaceId)) {
      return
    }
    const current = workspaces.value.find((w) => w.id === workspaceId)
    if (current) {
      updateWorkspace(workspaceId, {
        members: current.members.map((m) =>
          m.id === userId
            ? { ...m, role, canGrantWorkspaceAdmin: undefined }
            : m,
        ),
      })
    }
  }

  async function setMemberWorkspaceAdmin(
    userId: string,
    workspaceAdmin: boolean,
  ): Promise<SetWorkspaceAdminOutcome> {
    const generation = identityGeneration.value
    const workspaceId = activeWorkspaceId.value
    if (!workspaceId) return { ok: false, failure: 'no-workspace' }
    let updated: Member
    try {
      updated = workspaceAdmin
        ? await projectsApi.grantWorkspaceAdmin(userId)
        : await projectsApi.revokeWorkspaceAdmin(userId)
    } catch (error) {
      reportError(error, {
        errorType: 'failure_updating_workspace_admin',
        surface: 'workspace',
      })
      return { ok: false, failure: 'request-failed' }
    }
    const member = mapApiMemberToWorkspaceMember(updated)
    if (isStaleWorkspace(generation, workspaceId)) return { ok: true, member }
    const current = workspaces.value.find((w) => w.id === workspaceId)
    if (current) {
      updateWorkspace(workspaceId, {
        members: current.members.map((m) =>
          m.id === userId
            ? {
                ...m,
                role: member.role,
                workspaceAdmin: member.workspaceAdmin,
                ...(updated.capabilities && {
                  canGrantWorkspaceAdmin: member.canGrantWorkspaceAdmin,
                  canChangeRole: member.canChangeRole,
                  canRemove: member.canRemove,
                }),
              }
            : m,
        ),
      })
    }
    return { ok: true, member }
  }

  /**
   * Set or clear a member's monthly credit limit. Local-only until backend
   * persistence lands in FE-1278; `null` removes the cap.
   */
  function setMemberCreditLimit(userId: string, limit: number | null): void {
    const current = activeWorkspace.value
    if (!current) return
    updateActiveWorkspace({
      members: current.members.map((m) =>
        m.id === userId ? { ...m, monthlyCreditLimit: limit } : m,
      ),
    })
  }

  let latestInvitesRequest = 0

  /**
   * Fetch pending invites for the current workspace.
   */
  async function fetchPendingInvites(): Promise<WorkspacePendingInvite[]> {
    const request = ++latestInvitesRequest
    const generation = identityGeneration.value
    const workspaceId = activeWorkspaceId.value
    if (!workspaceId) return []

    const response = await workspaceApi.listInvites()
    const invites = response.invites.map(mapApiInviteToPendingInvite)
    if (
      request === latestInvitesRequest &&
      !isStaleWorkspace(generation, workspaceId)
    ) {
      updateWorkspace(workspaceId, {
        pendingInvites: invites,
        pendingInvitesLoaded: true,
      })
    }
    return invites
  }

  /**
   * Create an invite for the current workspace.
   */
  async function createInvite(email: string): Promise<WorkspacePendingInvite> {
    const generation = identityGeneration.value
    const workspaceId = activeWorkspaceId.value
    const response = await workspaceApi.createInvite({ email })
    const invite = mapApiInviteToPendingInvite(response)

    if (!workspaceId || isStaleWorkspace(generation, workspaceId)) {
      return invite
    }
    const current = workspaces.value.find((w) => w.id === workspaceId)
    if (current) {
      updateWorkspace(workspaceId, {
        pendingInvites: [...current.pendingInvites, invite],
      })
    }

    return invite
  }

  /**
   * Revoke a pending invite.
   */
  async function revokeInvite(inviteId: string): Promise<void> {
    const generation = identityGeneration.value
    const workspaceId = activeWorkspaceId.value
    await workspaceApi.revokeInvite(inviteId)
    if (!workspaceId || isStaleWorkspace(generation, workspaceId)) {
      return
    }
    const current = workspaces.value.find((w) => w.id === workspaceId)
    if (current) {
      updateWorkspace(workspaceId, {
        pendingInvites: current.pendingInvites.filter((i) => i.id !== inviteId),
      })
    }
  }

  const resendingInviteIds = new Set<string>()

  async function resendInvite(
    inviteId: string,
  ): Promise<WorkspacePendingInvite> {
    const generation = identityGeneration.value
    const resendKey = `${generation}:${inviteId}`
    const workspace = activeWorkspace.value
    const invite = workspace?.pendingInvites.find(
      (invite) => invite.id === inviteId,
    )
    if (resendingInviteIds.has(resendKey)) {
      console.error('Invite resend already in progress')
      if (invite) return invite
    }
    if (!workspace || !invite) {
      throw new Error('Invite not found')
    }
    resendingInviteIds.add(resendKey)
    try {
      const refreshed = mapApiInviteToPendingInvite(
        await workspaceApi.resendInvite(inviteId),
      )
      if (isStaleIdentity(generation)) return refreshed
      const currentWorkspace = workspaces.value.find(
        (candidate) => candidate.id === workspace.id,
      )
      if (currentWorkspace) {
        updateWorkspace(workspace.id, {
          pendingInvites: currentWorkspace.pendingInvites.map((invite) =>
            invite.id === inviteId ? refreshed : invite,
          ),
        })
      }
      return refreshed
    } finally {
      resendingInviteIds.delete(resendKey)
    }
  }

  /**
   * Accept a workspace invite.
   * Returns workspace info so UI can offer "View Workspace" button.
   */
  async function acceptInvite(
    token: string,
  ): Promise<{ workspaceId: string; workspaceName: string }> {
    const generation = identityGeneration.value
    const response = await workspaceApi.acceptInvite(token)

    // Refresh workspace list to include newly joined workspace. The invite is
    // already consumed at this point, so a refresh failure must not surface
    // as an accept failure — the next workspace fetch reconciles the list.
    if (!isStaleIdentity(generation)) {
      try {
        await refreshWorkspaces()
      } catch (error) {
        reportError(error, {
          errorType: 'error_refreshing_workspaces_after_invite_accept',
          surface: 'workspace',
        })
      }
    }

    return {
      workspaceId: response.workspace_id,
      workspaceName: response.workspace_name,
    }
  }

  /**
   * Clean up store resources.
   * Delegates to workspaceAuthStore for token cleanup.
   */
  function destroy(): void {
    const workspaceAuthStore = useWorkspaceAuthStore()
    workspaceAuthStore.destroy()
  }

  // A switch made in Desktop (its chooser, or another view) re-scopes this
  // view's credential. The tab drops its old scope at once and takes the new
  // workspace only once the account's list confirms it.
  async function followDesktopHostWorkspace(
    hostWorkspaceId: string,
  ): Promise<void> {
    const generation = identityGeneration.value
    mutableActiveWorkspaceId.value = null
    const isListed = () =>
      workspaces.value.some((w) => w.id === hostWorkspaceId)
    if (!isListed()) {
      await refreshWorkspaces().catch((error: unknown) =>
        reportError(error, {
          errorType: 'error_refreshing_workspaces_for_desktop_host',
          surface: 'workspace',
        }),
      )
      if (
        isStaleIdentity(generation) ||
        desktopHostUser.value?.workspaceId !== hostWorkspaceId
      ) {
        return
      }
    }
    if (isListed()) mutableActiveWorkspaceId.value = hostWorkspaceId
  }

  function retryInitializationForHost(): void {
    initialize().catch((error: unknown) =>
      reportError(error, {
        errorType: 'error_reinitializing_workspaces_for_desktop_host',
        surface: 'workspace',
      }),
    )
  }

  watch(desktopHostUser, (hostUser) => {
    if (!hostUser) {
      cancelUnreachableRetry()
      return
    }
    if (initState.value === 'loading') hostChangedWhileLoading = true
    if (initState.value === 'error') retryInitializationForHost()
  })

  function retryIfHostChangedWhileLoading(): boolean {
    const retry = hostChangedWhileLoading && desktopHostUser.value !== null
    hostChangedWhileLoading = false
    if (retry) retryInitializationForHost()
    return retry
  }

  watch(
    () => desktopHostUser.value?.workspaceId,
    (hostWorkspaceId) => {
      if (
        !hostWorkspaceId ||
        initState.value !== 'ready' ||
        hostWorkspaceId === mutableActiveWorkspaceId.value
      ) {
        return
      }
      void followDesktopHostWorkspace(hostWorkspaceId)
    },
  )

  function resetForIdentityChange(): void {
    identityGeneration.value++
    mutableWorkspaceTransitionGeneration.value++
    pendingWorkspaceSwitch = null
    initializationPromise = null
    openCloudRecovery = null
    hostChangedWhileLoading = false
    cancelUnreachableRetry()
    unreachableRetries = 0
    initState.value = 'uninitialized'
    workspaces.value = []
    serverRefusesCreation.value = false
    creationDeniedReason.value = undefined
    maxOwnedWorkspaces.value = undefined
    mutableActiveWorkspaceId.value = null
    error.value = null
    isCreating.value = false
    isDeleting.value = false
    isSwitching.value = false
    isFetchingWorkspaces.value = false
    loadedMemberWorkspaceIds.clear()
    inFlightMembersRequest = null
    resendingInviteIds.clear()
  }

  return {
    // State
    initState,
    workspaces,
    activeWorkspaceId,
    workspaceTransitionGeneration,
    identityGeneration: computed(() => identityGeneration.value),
    error,
    isCreating,
    isDeleting,
    isSwitching,
    isFetchingWorkspaces,

    // Computed
    activeWorkspace,
    personalWorkspace,
    isInPersonalWorkspace,
    sharedWorkspaces,
    canCreateWorkspace,
    serverRefusesCreation,
    creationDeniedReason,
    maxOwnedWorkspaces,
    createWorkspaceRefusal,
    members,
    membersLoaded,
    pendingInvites,
    pendingInvitesLoaded,
    originalOwnerId,
    workspaceId,
    workspaceName,

    // Initialization & Cleanup
    initialize,
    wasOpenCloudWorkspaceRefused,
    clearOpenCloudRecovery,
    destroy,
    resetForIdentityChange,
    refreshWorkspaces,

    // Workspace Actions
    switchWorkspace,
    waitForWorkspaceSwitch,
    forgetRevokedActiveWorkspace,
    createWorkspace,
    deleteWorkspace,
    renameWorkspace,
    updateWorkspaceName,
    leaveWorkspace,

    // Member Actions
    fetchMembers,
    ensureMembersLoaded,
    removeMember,
    changeMemberRole,
    setMemberWorkspaceAdmin,
    setMemberCreditLimit,

    // Invite Actions
    fetchPendingInvites,
    createInvite,
    revokeInvite,
    resendInvite,
    acceptInvite,

    updateActiveWorkspace,
  }
})

provideTeamWorkspaceStore(useTeamWorkspaceStore)
