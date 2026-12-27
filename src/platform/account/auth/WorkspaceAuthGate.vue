<template>
  <slot v-if="initializationState === 'ready'" />
  <main
    v-else-if="initializationState === 'choose_workspace'"
    ref="workspacePicker"
    class="flex size-full items-center justify-center bg-background p-8"
    aria-labelledby="open-cloud-workspace-heading"
    tabindex="-1"
  >
    <div class="flex w-full max-w-sm flex-col gap-3">
      <h1 id="open-cloud-workspace-heading" class="m-0 text-lg font-semibold">
        {{ $t('workspace.openCloudChoose') }}
      </h1>
      <p class="m-0 text-muted-foreground">
        {{ $t('workspace.openCloudUnavailable') }}
      </p>
      <p
        v-if="userEmail"
        class="m-0 font-medium"
        data-testid="open-cloud-account"
      >
        {{ userEmail }}
      </p>
      <WorkspaceSwitcherFlyout
        hide-footer
        :select-workspace="selectWorkspace"
        @select="initializationState = 'ready'"
      />
      <p v-if="selectionFailed" class="m-0 text-destructive" role="alert">
        {{ $t('workspace.switchFailed') }}
      </p>
      <Button variant="secondary" class="self-start" @click="handleSignOut">
        {{ $t('auth.signOut.signOut') }}
      </Button>
    </div>
  </main>
  <div
    v-else-if="initializationState === 'no_workspace'"
    ref="errorPanel"
    class="flex size-full items-center justify-center bg-background p-8"
    role="alert"
    tabindex="-1"
  >
    <div class="flex max-w-md flex-col items-center gap-4 text-center">
      <i
        aria-hidden="true"
        class="icon-[lucide--users] size-8 text-muted-foreground"
      />
      <div>
        <h1 class="m-0 text-lg font-semibold">
          {{ $t('workspaceAuth.noWorkspaceAccess.title') }}
        </h1>
        <p class="mt-2 mb-0 text-muted-foreground">
          {{ $t('workspaceAuth.noWorkspaceAccess.detail') }}
        </p>
      </div>
      <Button variant="secondary" @click="handleSignOut">
        {{ $t('auth.signOut.signOut') }}
      </Button>
    </div>
  </div>
  <div
    v-else-if="initializationState !== 'initializing'"
    ref="errorPanel"
    class="flex size-full items-center justify-center bg-background p-8"
    role="alert"
    tabindex="-1"
  >
    <div class="flex max-w-md flex-col items-center gap-4 text-center">
      <i
        aria-hidden="true"
        class="icon-[lucide--triangle-alert] size-8 text-destructive"
      />
      <div>
        <h1 class="m-0 text-lg font-semibold">
          {{ $t('workspaceAuth.initializationFailed') }}
        </h1>
        <p class="mt-2 mb-0 text-muted-foreground">
          {{
            $t(
              initializationRetryable
                ? 'workspaceAuth.initializationFailedDetail'
                : 'workspaceAuth.initializationFailedSignOutDetail',
            )
          }}
        </p>
      </div>
      <Button
        v-if="initializationRetryable"
        :aria-busy="initializationState === 'retrying'"
        :disabled="initializationState === 'retrying'"
        @click="retryInitialization"
      >
        {{ $t('workspaceAuth.retry') }}
      </Button>
      <Button variant="secondary" @click="handleSignOut">
        {{ $t('auth.signOut.signOut') }}
      </Button>
    </div>
  </div>
</template>

<script setup lang="ts">
import { signedInOnWebSession } from '@comfyorg/api-client/webSessionFetch'
import Button from '@comfyorg/design-system/button/Button'
import { reportError } from '@comfyorg/telemetry/reportError'
import type { ReportErrorOptions } from '@comfyorg/telemetry/reportError'
/**
 * WorkspaceAuthGate - Cloud workspace auth checkpoint.
 *
 * This gate ensures proper initialization order for workspace-scoped auth:
 * 1. Wait for Firebase auth to resolve
 * 2. Load authenticated remote configuration
 * 3. Initialize the workspace token and store before rendering
 *
 * This prevents race conditions where API calls use Firebase tokens
 * instead of workspace tokens.
 *
 * The splash loader in index.html (z-9999) covers the screen during this
 * phase, so no separate loading indicator is needed here.
 */
import { until } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import {
  computed,
  nextTick,
  onMounted,
  onUnmounted,
  ref,
  useTemplateRef,
  watch,
} from 'vue'
import { useRouter } from 'vue-router'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import WorkspaceSwitcherFlyout from '@/platform/account/components/WorkspaceSwitcherFlyout.vue'
import { useAuthActions } from '@/platform/auth/composables/useAuthActions'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { SessionRevokedError } from '@/platform/auth/session/sessionRevokedError'
import { useApiKeyAuthStore } from '@/platform/auth/stores/apiKeyAuthStore'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useWorkspaceAuthStore } from '@/platform/auth/workspace/workspaceAuthStore'
import { useBillingCapabilities } from '@/platform/billing/composables/useBillingCapabilities'
import { rememberPaymentLinkWorkspace } from '@/platform/billing/subscription/utils/paymentLinkWorkspace'
import { syncWorkspaceTelemetryContext } from '@/platform/billing/telemetry/workspaceTelemetryContext'
import { isCloud } from '@/platform/distribution/types'
import {
  NoWorkspaceAccessError,
  isAccountScheduledForDeletion,
} from '@/platform/remote/ingest/ingestApiError'
import { refreshRemoteConfig } from '@/platform/remoteConfig/refreshRemoteConfig'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { useOpenCloudWorkspace } from '@/platform/workspace/composables/useOpenCloudWorkspace'
import { OpenCloudSsoChoiceRequired } from '@/platform/workspace/openCloudLaunch'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

const FIREBASE_INIT_TIMEOUT_MS = 16_000
const CONFIG_REFRESH_TIMEOUT_MS = 10_000

const initializationState = ref<
  | 'initializing'
  | 'retrying'
  | 'ready'
  | 'error'
  | 'no_workspace'
  | 'choose_workspace'
>(isCloud ? 'initializing' : 'ready')
const initializationRetryable = ref(true)
const errorPanel = useTemplateRef<HTMLElement>('errorPanel')
const workspacePicker = useTemplateRef<HTMLElement>('workspacePicker')
const router = useRouter()
const { userEmail } = useCurrentUser()
const {
  resolveWorkspaceOpen,
  chooseWorkspace,
  selectionFailed,
  getWorkspaceRetryPath,
} = useOpenCloudWorkspace()
const billingCapabilities = useBillingCapabilities()
const remoteConfigStore = useRemoteConfigStore()
syncWorkspaceTelemetryContext()
let signingOut = false
let accountDeleted = false
let initializationGeneration = 0
let initializationController: AbortController | null = null
let backgroundInitialization: Promise<void> | null = null
let backgroundInitializationUserId: string | null | undefined

function cancelInitialization(): void {
  initializationGeneration++
  initializationController?.abort()
  initializationController = null
  backgroundInitialization = null
  backgroundInitializationUserId = undefined
}

/** A tab signed in on the web session carries its workspace on the session. */
async function requiresUnifiedToken(): Promise<boolean> {
  return (
    isCloud &&
    useAuthStore().currentUser !== null &&
    !(await signedInOnWebSession())
  )
}

/** A session sign-in mid-setup lifts the need for the token that went missing. */
async function missingUnifiedToken(hasToken: boolean): Promise<boolean> {
  return !hasToken && (await requiresUnifiedToken())
}

async function initialize(): Promise<void> {
  if (!isCloud) {
    void initializeWorkspacesInBackground()
    return
  }

  cancelInitialization()
  const generation = initializationGeneration
  const controller = new AbortController()
  initializationController = controller

  const authStore = useAuthStore()
  const { isInitialized, isAuthenticated, signedInWithSso } =
    storeToRefs(authStore)

  try {
    await until(() => isInitialized.value || signedInWithSso.value).toBe(true, {
      timeout: FIREBASE_INIT_TIMEOUT_MS,
      throwOnTimeout: true,
    })
    if (generation !== initializationGeneration) return

    if (!isAuthenticated.value) {
      initializationState.value = 'ready'
      return
    }

    let timeoutId: ReturnType<typeof setTimeout>
    await Promise.race([
      refreshRemoteConfig({ useAuth: true, signal: controller.signal }),
      new Promise<never>((_, reject) => {
        timeoutId = setTimeout(() => {
          controller.abort()
          reject(new Error('Config refresh timeout'))
        }, CONFIG_REFRESH_TIMEOUT_MS)
      }),
    ]).finally(() => clearTimeout(timeoutId))
    if (generation !== initializationGeneration) return
    if (remoteConfigStore.loadState !== 'authenticated') {
      throw new Error('Failed to load authenticated remote config')
    }

    const workspaceAuthStore = useWorkspaceAuthStore()
    const needsUnifiedToken = await requiresUnifiedToken()
    if (generation !== initializationGeneration) return
    if (needsUnifiedToken) {
      const authenticated = await workspaceAuthStore.mintAtLogin()
      if (generation !== initializationGeneration) return
      if (!authenticated && workspaceAuthStore.accountScheduledForDeletion) {
        await signOutDeletedAccount()
        return
      }
      if (await missingUnifiedToken(authenticated)) {
        throw new Error('Failed to initialize unified cloud auth')
      }
    }

    await initializeWorkspaceMode()
    if (generation !== initializationGeneration) return
    void billingCapabilities.initialize(controller.signal)
    const hasUnifiedToken = Boolean(workspaceAuthStore.getUnifiedToken())
    if (needsUnifiedToken && (await missingUnifiedToken(hasUnifiedToken))) {
      throw new Error('Unified cloud auth was cleared during workspace setup')
    }

    if (generation === initializationGeneration) {
      await completeInitialization(generation)
    }
  } catch (error) {
    await handleInitializationFailure(error, generation)
  }
}

async function handleInitializationFailure(error: unknown, generation: number) {
  if (generation !== initializationGeneration) return
  if (error instanceof OpenCloudSsoChoiceRequired) {
    rememberPaymentLinkWorkspace(router.currentRoute.value.query)
    await showWorkspacePicker(generation)
    return
  }
  if (isAccountScheduledForDeletion(error)) {
    await signOutDeletedAccount()
    return
  }
  reportError(error, {
    surface: 'auth',
    errorType: 'workspace_auth_gate_initialization_failure',
    ...initializationFailureReport(error),
  })
  initializationRetryable.value = isRetryableInitializationError(error)
  initializationState.value =
    useFeatureFlags().flags.ssoEnabled &&
    error instanceof NoWorkspaceAccessError
      ? 'no_workspace'
      : 'error'
  document.getElementById('splash-loader')?.remove()
  await nextTick()
  if (generation !== initializationGeneration) return
  errorPanel.value?.focus()
}

function selectWorkspace(id: string): Promise<boolean> {
  const generation = initializationGeneration
  return chooseWorkspace(
    id,
    () => !signingOut && generation === initializationGeneration,
  )
}

async function completeInitialization(generation: number) {
  const isCurrent = () => !signingOut && generation === initializationGeneration
  const workspaceOpen = await resolveWorkspaceOpen(
    rememberPaymentLinkWorkspace,
    isCurrent,
  )
  if (!isCurrent() || workspaceOpen === 'switching') return
  if (workspaceOpen === 'choose_workspace') {
    await showWorkspacePicker(generation)
    return
  }
  initializationState.value = 'ready'
}

async function showWorkspacePicker(generation: number) {
  initializationState.value = 'choose_workspace'
  document.getElementById('splash-loader')?.remove()
  await nextTick()
  if (generation === initializationGeneration) workspacePicker.value?.focus()
}

function initializationFailureReport(
  error: unknown,
): Pick<ReportErrorOptions, 'level' | 'tags'> {
  return error instanceof SessionRevokedError
    ? {
        level: 'warning',
        tags: { failure_code: error.code, outcome: 'gave_up' },
      }
    : { level: 'error' }
}

function isRetryableInitializationError(error: unknown): boolean {
  if (
    remoteConfigStore.errorStatus === 401 ||
    remoteConfigStore.errorStatus === 403
  ) {
    return false
  }
  if (error instanceof SessionRevokedError) return false
  return !(
    error instanceof Error && error.message === 'No workspaces available'
  )
}

async function retryInitialization(): Promise<void> {
  initializationState.value = 'retrying'
  await initialize()
}

async function signOutDeletedAccount(): Promise<void> {
  if (signingOut) return
  signingOut = true
  accountDeleted = true
  cancelInitialization()
  try {
    const signedOut = await useAuthActions().logout({
      signInPath: router.resolve({ name: 'cloud-account-deleted' }).href,
      continueToSignInOnError: true,
    })
    if (signedOut === true) return
    initializationRetryable.value = false
    initializationState.value = 'error'
    document.getElementById('splash-loader')?.remove()
    await nextTick()
    errorPanel.value?.focus()
  } finally {
    signingOut = false
  }
}

async function handleSignOut(): Promise<void> {
  if (accountDeleted) return signOutDeletedAccount()
  if (signingOut) return
  signingOut = true
  cancelInitialization()
  try {
    const retryPath = getWorkspaceRetryPath()
    if (retryPath === undefined) {
      await useAuthActions().logout()
      return
    }
    const { href } = router.resolve({
      name: 'cloud-login',
      query: {
        switchAccount: 'true',
        previousFullPath: encodeURIComponent(retryPath),
      },
    })
    await useAuthActions().logout({ signInPath: href })
  } finally {
    signingOut = false
  }
}

async function initializeWorkspaceMode(): Promise<void> {
  const workspaceStore = useTeamWorkspaceStore()
  if (workspaceStore.initState !== 'ready') await workspaceStore.initialize()
  if (
    workspaceStore.initState !== 'ready' ||
    !workspaceStore.activeWorkspaceId
  ) {
    throw new Error('Failed to initialize workspace context')
  }
}

function localSessionIdentity(): string | null {
  const { userId } = storeToRefs(useAuthStore())
  if (userId.value) return userId.value
  const apiKeyStore = useApiKeyAuthStore()
  return apiKeyStore.isAuthenticated ? apiKeyStore.getApiKey() : null
}

function initializeWorkspacesInBackground(): Promise<void> {
  const { isInitialized } = storeToRefs(useAuthStore())
  const sessionId = localSessionIdentity()
  if (
    backgroundInitialization &&
    backgroundInitializationUserId === sessionId
  ) {
    return backgroundInitialization
  }

  cancelInitialization()
  const generation = initializationGeneration
  backgroundInitializationUserId = sessionId

  const operation = (async () => {
    if (!isInitialized.value) {
      await until(isInitialized).toBe(true, {
        timeout: FIREBASE_INIT_TIMEOUT_MS,
        throwOnTimeout: true,
      })
    }
    if (
      sessionId === null ||
      generation !== initializationGeneration ||
      localSessionIdentity() !== sessionId
    ) {
      return
    }
    await initializeWorkspaceMode()
    if (generation !== initializationGeneration) return
    void billingCapabilities.initialize()
  })().catch((error: unknown) => {
    if (generation === initializationGeneration) {
      console.warn(
        '[WorkspaceAuthGate] Background workspace initialization failed:',
        error,
      )
    }
  })

  backgroundInitialization = operation
  void operation.finally(() => {
    if (backgroundInitialization === operation) {
      backgroundInitialization = null
      backgroundInitializationUserId = undefined
    }
  })
  return operation
}

// Initialize on mount. This gate should be placed on the authenticated layout
// (LayoutDefault) so it mounts fresh after login and unmounts on logout.
// The router guard ensures only authenticated users reach this layout.
onMounted(() => {
  void initialize()
})

if (!isCloud) {
  const sessionIdentity = computed(() => localSessionIdentity())
  watch(sessionIdentity, (identity, previousIdentity) => {
    if (previousIdentity !== null && identity !== previousIdentity) {
      useTeamWorkspaceStore().resetForIdentityChange()
    }
    if (identity) {
      void initializeWorkspacesInBackground()
    } else {
      cancelInitialization()
    }
  })
}
onUnmounted(cancelInitialization)
</script>
