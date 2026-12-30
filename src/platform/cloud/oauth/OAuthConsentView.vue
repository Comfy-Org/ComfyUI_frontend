<template>
  <main
    class="mx-auto flex min-h-screen max-w-lg flex-col justify-center p-6 max-sm:pt-16"
  >
    <OAuthConsentAccountSignIn
      v-if="challenge?.account_sign_in"
      :client-name="challenge.client_display_name"
      :client-icon-src="clientIconSrc"
      :account="signedInAccount"
      :can-switch="canSwitchAccount"
      :submitting="submitting === 'allow'"
      :switching="switchingAccount"
      :error-message="errorMessage"
      @continue="submit('allow')"
      @switch="switchAccount"
    />
    <section v-else-if="challenge" class="flex flex-col gap-8">
      <header class="flex flex-col items-center gap-4 text-center">
        <OAuthConsentAppIcons :client-icon-src="clientIconSrc" />
        <div class="flex flex-col items-center gap-2">
          <h1 class="m-0 text-2xl/tight font-semibold text-foreground">
            {{
              t('oauth.consent.title', {
                client: challenge.client_display_name,
              })
            }}
          </h1>
          <p
            v-if="verified"
            class="m-0 flex items-center gap-1 text-xs wrap-anywhere text-muted-foreground"
            data-testid="client-verified"
          >
            <i
              :class="verifiedIconClass"
              aria-hidden="true"
              data-testid="client-verified-icon"
            />
            {{
              t('oauth.consent.verifiedNotice', {
                platform: verified.display_name,
                host: destinationHost,
              })
            }}
          </p>
          <template v-else-if="!isFirstPartyClient(challenge)">
            <Badge
              variant="compact"
              severity="warning"
              data-testid="client-unverified"
            >
              {{ t('oauth.consent.unverifiedBadge') }}
            </Badge>
            <p
              class="m-0 text-xs wrap-anywhere text-muted-foreground"
              data-testid="client-unverified-notice"
            >
              {{
                destinationHost
                  ? t('oauth.consent.unverifiedNotice', {
                      host: destinationHost,
                    })
                  : t('oauth.consent.unverifiedNoticeNoHost')
              }}
            </p>
          </template>
          <p class="m-0 text-sm text-muted-foreground">
            {{ t('oauth.consent.subtitle', { resource: resourceName }) }}
          </p>
        </div>
      </header>

      <OAuthConsentAccountRow
        :account="signedInAccount"
        :can-switch="canSwitchAccount"
        :switching="switchingAccount"
        :disabled="isSubmitting || switchingAccount"
        @switch="switchAccount"
      />

      <section class="flex flex-col gap-2">
        <div class="flex items-baseline justify-between gap-2">
          <p class="m-0 text-sm font-medium">
            {{ t('oauth.consent.workspaceLabel') }}
          </p>
          <p
            v-if="showWorkspaceHint"
            class="m-0 text-xs text-muted-foreground"
            data-testid="workspace-hint"
          >
            {{ t('oauth.consent.workspaceHint') }}
          </p>
        </div>
        <div
          v-if="challenge.workspaces.length === 0"
          class="rounded-lg bg-ink-400 p-3 text-sm text-muted-foreground"
        >
          {{ t('oauth.consent.noWorkspaces') }}
        </div>
        <RadioGroupRoot
          v-else
          v-model="selectedWorkspaceId"
          :aria-label="t('oauth.consent.workspaceLabel')"
          class="m-0 flex scrollbar-custom max-h-72 list-none flex-col divide-y divide-white/10 overflow-hidden overflow-y-auto rounded-lg bg-ink-400 p-0"
        >
          <RadioGroupItem
            v-for="workspace in challenge.workspaces"
            :key="workspace.id"
            :value="workspace.id"
            :class="
              cn(
                'flex w-full cursor-pointer items-center gap-3 border-none bg-transparent p-3 text-left transition-colors',
                'hover:bg-ink-300',
                'focus-visible:ring-1 focus-visible:ring-ring focus-visible:outline-none focus-visible:ring-inset',
                selectedWorkspaceId === workspace.id && 'bg-ink-200',
              )
            "
          >
            <WorkspaceProfilePic
              class="size-8 shrink-0 text-sm"
              :workspace-name="workspace.name"
            />
            <div class="flex min-w-0 flex-1 flex-col">
              <span class="truncate text-sm text-foreground">
                {{ workspace.name }}
              </span>
              <span class="text-xs text-muted-foreground">
                {{ workspaceSecondaryLabel(workspace) }}
              </span>
            </div>
            <span
              class="flex size-4 shrink-0 items-center justify-center rounded-full border border-muted-foreground"
              :class="
                selectedWorkspaceId === workspace.id && 'border-foreground'
              "
              aria-hidden="true"
            >
              <span
                v-if="selectedWorkspaceId === workspace.id"
                class="size-2 rounded-full bg-foreground"
              />
            </span>
          </RadioGroupItem>
        </RadioGroupRoot>
      </section>

      <section class="flex flex-col gap-3">
        <p class="m-0 text-sm font-medium">
          {{ t('oauth.consent.detailsHeader') }}
        </p>
        <div class="flex flex-col gap-1.5 rounded-lg bg-ink-400 p-3">
          <span class="text-xs text-muted-foreground">
            {{ t('oauth.consent.permissionsHeader') }}
          </span>
          <ul
            class="m-0 flex scrollbar-custom max-h-72 list-none flex-col gap-1.5 overflow-y-auto p-0"
          >
            <li
              v-for="scope in challenge.scopes"
              :key="scope"
              class="flex items-center gap-2"
            >
              <i
                class="icon-[lucide--check] text-brand-yellow"
                aria-hidden="true"
              />
              <span class="text-sm">
                {{ scopeLabel(scope) }}
              </span>
            </li>
          </ul>
        </div>
        <div
          v-if="challenge.redirect_uri"
          class="flex flex-col gap-1.5 rounded-lg bg-ink-400 p-3 text-xs"
        >
          <span class="text-muted-foreground">
            {{ t('oauth.consent.redirectNotice') }}
          </span>
          <code
            class="block truncate rounded-md bg-ink-200 px-3 py-2 font-mono text-xs text-foreground"
            :title="challenge.redirect_uri"
          >
            {{ challenge.redirect_uri }}
          </code>
        </div>
      </section>

      <p
        v-show="errorMessage"
        role="alert"
        class="m-0 rounded-md border border-destructive bg-destructive/10 p-3 text-sm text-destructive"
      >
        {{ errorMessage }}
      </p>

      <footer class="flex flex-col gap-2">
        <Button
          variant="secondary"
          size="lg"
          class="w-full bg-ink-500 hover:bg-ink-400"
          :loading="submitting === 'allow'"
          :disabled="
            isSubmitting || switchingAccount || !selectedWorkspaceIsValid
          "
          @click="submit('allow')"
        >
          {{ t('oauth.consent.allow') }}
        </Button>
        <Button
          variant="secondary"
          size="lg"
          class="w-full bg-ink-600 hover:bg-ink-400"
          :loading="submitting === 'deny'"
          :disabled="isSubmitting || switchingAccount"
          @click="submit('deny')"
        >
          {{ t('oauth.consent.deny') }}
        </Button>
      </footer>
    </section>

    <div v-else-if="errorMessage" class="flex flex-col gap-4">
      <p
        role="alert"
        class="m-0 rounded-md border border-destructive bg-destructive/10 p-3 text-center text-sm text-destructive"
      >
        {{ errorMessage }}
      </p>
      <Button
        v-if="signInAgainPath"
        variant="secondary"
        size="lg"
        class="w-full bg-ink-500 hover:bg-ink-400"
        @click="signInAgain"
      >
        {{ t('oauth.consent.signInAgain') }}
      </Button>
    </div>
    <p v-else class="m-0 text-center text-sm text-muted-foreground">
      {{ t('oauth.consent.loading') }}
    </p>
  </main>
</template>

<script setup lang="ts">
import Badge from '@comfyorg/design-system/badge/Badge'
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
import { RadioGroupItem, RadioGroupRoot } from 'reka-ui'
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute } from 'vue-router'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import { useAuthActions } from '@/platform/auth/composables/useAuthActions'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import {
  OAuthApiError,
  fetchOAuthConsentChallenge,
  firstPartyClientIcon,
  isFirstPartyClient,
  redirectHost,
  submitOAuthConsentDecision,
  verifiedClient,
  verifiedClientIcon,
} from '@/platform/cloud/oauth/oauthApi'
import type {
  OAuthConsentChallenge,
  OAuthWorkspace,
} from '@/platform/cloud/oauth/oauthApi'
import OAuthConsentAccountRow from '@/platform/cloud/oauth/OAuthConsentAccountRow.vue'
import OAuthConsentAccountSignIn from '@/platform/cloud/oauth/OAuthConsentAccountSignIn.vue'
import OAuthConsentAppIcons from '@/platform/cloud/oauth/OAuthConsentAppIcons.vue'
import {
  clearOAuthRequestId,
  getOAuthRequestId,
  isOAuthRequestId,
} from '@/platform/cloud/oauth/oauthState'
import WorkspaceProfilePic from '@/platform/workspace/components/WorkspaceProfilePic.vue'

const { initialChallenge } = defineProps<{
  initialChallenge?: OAuthConsentChallenge
}>()

const { t, te } = useI18n()
const route = useRoute()
const { flags } = useFeatureFlags()
const { userEmail, userPhotoUrl } = useCurrentUser()

function getDefaultWorkspaceId(
  source: OAuthConsentChallenge | undefined,
): string | undefined {
  return source?.workspaces.length === 1 ? source.workspaces[0].id : undefined
}

const challenge = ref<OAuthConsentChallenge | null>(initialChallenge ?? null)
const selectedWorkspaceId = ref<string | undefined>(
  getDefaultWorkspaceId(initialChallenge),
)
const errorMessage = ref('')
const submitting = ref<'allow' | 'deny' | null>(null)
const isSubmitting = computed(() => submitting.value !== null)
const switchingAccount = ref(false)
const signInAgainPath = ref<string>()

// Cloud's fact that this sign-in covers the whole account (Comfy Desktop): the
// page asks for no workspace and posts the one Cloud names. The click stays;
// it is the only sign that the user started the sign-in.
const accountSignIn = computed(() => challenge.value?.account_sign_in)

const canSwitchAccount = computed(() => flags.oauthConsentSwitchAccountEnabled)

const signedInAccount = computed(() => {
  if (!accountSignIn.value && !canSwitchAccount.value) return null
  const sessionEmail = challenge.value?.user_email
  if (!sessionEmail) return null
  return {
    email: sessionEmail,
    displayName: challenge.value?.user_display_name,
    photoUrl:
      sessionEmail.toLowerCase() === userEmail.value?.toLowerCase()
        ? userPhotoUrl.value
        : null,
  }
})

const clientIconSrc = computed(() =>
  challenge.value ? firstPartyClientIcon(challenge.value) : undefined,
)

const resourceName = computed(
  () =>
    challenge.value?.resource_display_name ??
    t('oauth.consent.resourceFallback'),
)

const destinationHost = computed(() =>
  redirectHost(challenge.value?.redirect_uri),
)

const verified = computed(() =>
  challenge.value && destinationHost.value
    ? verifiedClient(challenge.value)
    : undefined,
)

const verifiedIconClass = computed(() => {
  const icon = verified.value && verifiedClientIcon(verified.value.platform)
  return cn(icon || 'hidden', 'shrink-0')
})

const selectedWorkspaceIsValid = computed(() =>
  Boolean(
    selectedWorkspaceId.value &&
    challenge.value?.workspaces.some(
      (workspace) => workspace.id === selectedWorkspaceId.value,
    ),
  ),
)

const canAllow = computed(
  () => Boolean(accountSignIn.value) || selectedWorkspaceIsValid.value,
)

// Multiple unmarked radio rows give no visual cue that one must be picked
// before Continue enables. Nudge once there's a real choice to make.
const showWorkspaceHint = computed(
  () =>
    (challenge.value?.workspaces.length ?? 0) > 1 &&
    !selectedWorkspaceIsValid.value,
)

function scopeLabel(scope: string): string {
  const key = `oauth.scopes.${scope}.label`
  return te(key) ? t(key) : scope
}

// Row's secondary label: personal workspaces show "Personal" (role is
// always implicit owner); team workspaces show the role ("Owner"/"Member").
function workspaceSecondaryLabel(workspace: OAuthWorkspace): string {
  if (workspace.type === 'personal') return t('oauth.workspace.personal')
  return workspace.role === 'owner'
    ? t('oauth.workspace.owner')
    : t('oauth.workspace.member')
}

function requestIdFromRoute(): string | null {
  return typeof route.query.oauth_request_id === 'string'
    ? route.query.oauth_request_id
    : getOAuthRequestId()
}

async function loadChallenge() {
  const oauthRequestId = requestIdFromRoute()
  if (!oauthRequestId) {
    errorMessage.value = t('oauth.consent.missingRequest')
    return
  }
  try {
    const next = await fetchOAuthConsentChallenge(oauthRequestId)
    challenge.value = next
    selectedWorkspaceId.value = getDefaultWorkspaceId(next)
  } catch (error) {
    if (error instanceof OAuthApiError && error.code === 'login_required') {
      errorMessage.value = t('oauth.consent.loginRequired')
      signInAgainPath.value = switchAccountSignInPath(oauthRequestId)
      return
    }
    errorMessage.value = messageForError(error)
  }
}

function signInAgain() {
  if (signInAgainPath.value) window.location.assign(signInAgainPath.value)
}

function messageForError(error: unknown): string {
  if (error instanceof OAuthApiError) {
    if (error.status === 400) return t('oauth.consent.errorExpired')
    if (error.status === 401) return t('oauth.consent.sessionError')
    if (error.status === 403) return forbiddenMessage(error.code)
    if (error.status === 404) return t('oauth.consent.errorUnavailable')
  }
  return t('oauth.consent.genericError')
}

function forbiddenMessage(code: string | undefined): string {
  return code === 'origin_not_allowed' || code === 'cross_site_request'
    ? t('oauth.consent.errorOriginRefused')
    : t('oauth.consent.errorScopeBroadening')
}

async function submit(decision: 'allow' | 'deny') {
  if (!challenge.value) return
  if (decision === 'allow' && !canAllow.value) return
  const workspaceId =
    accountSignIn.value?.workspace_id ??
    selectedWorkspaceId.value ??
    challenge.value.workspaces[0]?.id
  if (!workspaceId) {
    errorMessage.value = t('oauth.consent.genericError')
    return
  }

  errorMessage.value = ''
  submitting.value = decision
  try {
    await submitOAuthConsentDecision({
      oauthRequestId: challenge.value.oauth_request_id,
      csrfToken: challenge.value.csrf_token,
      decision,
      workspaceId,
      expectedRedirectUri: challenge.value.redirect_uri,
    })
    clearOAuthRequestId()
  } catch (error) {
    errorMessage.value = messageForError(error)
  } finally {
    submitting.value = null
  }
}

function switchAccountSignInPath(oauthRequestId: string): string {
  const query = new URLSearchParams({ switchAccount: 'true' })
  if (isOAuthRequestId(oauthRequestId)) {
    query.set('oauth_request_id', oauthRequestId)
  }
  return `/cloud/login?${query}`
}

async function switchAccount() {
  if (!challenge.value) return
  switchingAccount.value = true
  const signedOut = await useAuthActions().logout({
    signInPath: switchAccountSignInPath(challenge.value.oauth_request_id),
  })
  if (signedOut === false) switchingAccount.value = false
  else if (signedOut === undefined) window.location.reload()
}

onMounted(() => {
  if (!initialChallenge) {
    void loadChallenge()
  }
})
</script>
