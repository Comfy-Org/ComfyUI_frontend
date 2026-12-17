<template>
  <AppDialogPanel body-class="flex flex-col gap-4" @close="onCancel">
    <template #title>
      {{ $t('auth.deleteAccount.title') }}
    </template>

    <div class="flex flex-col gap-2 text-sm text-muted-foreground">
      <p class="m-0">{{ $t('auth.deleteAccount.removesIntro') }}</p>
      <ul class="m-0 flex list-disc flex-col gap-1 pl-5">
        <li>{{ $t('auth.deleteAccount.removesSignIn') }}</li>
        <li>{{ $t('auth.deleteAccount.removesContent') }}</li>
        <li>{{ $t('auth.deleteAccount.removesApiKeys') }}</li>
        <li>{{ $t('auth.deleteAccount.removesCredits') }}</li>
      </ul>
      <p class="m-0">{{ $t('auth.deleteAccount.publishedNote') }}</p>
      <p class="m-0">{{ $t('auth.deleteAccount.workflowsNote') }}</p>
      <p class="m-0">{{ $t('auth.deleteAccount.teamNote') }}</p>
      <p class="m-0">{{ $t('auth.deleteAccount.keptNote') }}</p>
      <p class="m-0 font-medium text-foreground">
        {{ $t('auth.deleteAccount.irreversible') }}
      </p>
    </div>

    <AppSpinner v-if="state.kind === 'loading'" class="size-6" />

    <p
      v-else-if="state.kind === 'desktop'"
      role="alert"
      class="m-0 rounded-lg bg-secondary p-3 text-sm"
    >
      {{ $t('auth.deleteAccount.desktopApp') }}
    </p>

    <p
      v-else-if="state.kind === 'unavailable'"
      role="alert"
      class="m-0 text-sm text-destructive"
    >
      {{ $t('auth.deleteAccount.loadFailed') }}
    </p>

    <div
      v-else-if="state.kind === 'blocked'"
      role="alert"
      class="flex flex-col gap-2 rounded-lg bg-secondary p-3 text-sm"
    >
      <p class="m-0 font-medium">{{ $t('auth.deleteAccount.blockedIntro') }}</p>
      <ul class="m-0 flex list-disc flex-col gap-1 pl-5">
        <li v-for="blocker in state.blockers" :key="blocker">
          {{ blockerText(blocker) }}
        </li>
      </ul>
    </div>

    <div v-else class="flex flex-col gap-2 text-sm">
      <label for="delete-account-confirm-email" class="text-muted-foreground">
        {{ $t('auth.deleteAccount.confirmLabel', { email }) }}
      </label>
      <input
        id="delete-account-confirm-email"
        v-model="typedEmail"
        type="email"
        autocomplete="off"
        class="h-10 w-full rounded-lg border-none bg-secondary px-4 placeholder:text-muted-foreground focus:ring-1 focus:ring-ring focus:outline-none"
        @keydown.enter="canSubmit && onDelete()"
      />
      <p v-if="emailRejected" role="alert" class="m-0 text-destructive">
        {{ $t('auth.deleteAccount.emailMismatch') }}
      </p>
    </div>

    <template #footer>
      <Button variant="muted-textonly" :disabled="submitting" @click="onCancel">
        {{ $t('g.cancel') }}
      </Button>
      <Button
        variant="destructive"
        size="lg"
        :loading="submitting"
        :disabled="!canSubmit"
        @click="onDelete"
      >
        {{ $t('auth.deleteAccount.button') }}
      </Button>
    </template>
  </AppDialogPanel>
</template>

<script setup lang="ts">
import { computed, onMounted, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRouter } from 'vue-router'

import Button from '@comfyorg/design-system/button/Button'
import { reportError } from '@comfyorg/telemetry/reportError'
import AppSpinner from '@/components/common/AppSpinner.vue'
import AppDialogPanel from '@/components/dialog/AppDialogPanel.vue'
import { useToast } from '@/components/ui/toast/toastStore'
import { useFreshSignIn } from '@/platform/auth/composables/useFreshSignIn'
import {
  readAccountDeletionEligibility,
  requestAccountDeletion
} from '@/platform/account/deletion/accountDeletionApi'
import type { AccountDeletionBlocker } from '@/platform/account/deletion/accountDeletionApi'
import { DELETE_ACCOUNT_DIALOG_KEY } from '@/platform/account/deletion/constants'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useAuthStore } from '@/platform/auth/stores/authStore'
import { useDialogStore } from '@/stores/dialogStore'

const { email } = defineProps<{ email: string }>()

type DialogState =
  | { kind: 'loading' }
  | { kind: 'unavailable' }
  | { kind: 'desktop' }
  | { kind: 'blocked'; blockers: AccountDeletionBlocker[] }
  | { kind: 'ready' }

const BLOCKER_KEYS: Readonly<Record<AccountDeletionBlocker, string>> = {
  billing_active: 'auth.deleteAccount.blockers.billing_active',
  team_workspace_owner: 'auth.deleteAccount.blockers.team_workspace_owner',
  managed_by_organization:
    'auth.deleteAccount.blockers.managed_by_organization',
  self_serve_unavailable: 'auth.deleteAccount.blockers.self_serve_unavailable'
}

const { t } = useI18n()
const router = useRouter()
const toast = useToast()
const dialogStore = useDialogStore()
const authStore = useAuthStore()
const { askForFreshSignIn } = useFreshSignIn()
const { needsFirebaseSignIn } = useCurrentUser()

const state = ref<DialogState>({ kind: 'loading' })
const typedEmail = ref('')
const emailRejected = ref(false)
const submitting = ref(false)

const emailMatches = computed(
  () => typedEmail.value.trim().toLowerCase() === email.trim().toLowerCase()
)
const canSubmit = computed(
  () => state.value.kind === 'ready' && emailMatches.value && !submitting.value
)

function blockerText(blocker: AccountDeletionBlocker): string {
  return t(BLOCKER_KEYS[blocker])
}

onMounted(async () => {
  // Ingest refuses Desktop's Cloud view: its sign-in time is the session
  // hand-off, so a fresh sign-in there can never satisfy the deletion check.
  if (window.__comfyDesktop2 !== undefined) {
    state.value = { kind: 'desktop' }
    return
  }
  const read = await readAccountDeletionEligibility()
  if (!read.ok) {
    state.value = { kind: 'unavailable' }
  } else if (read.canDelete) {
    state.value = { kind: 'ready' }
  } else {
    state.value = { kind: 'blocked', blockers: read.blockers }
  }
})

function onCancel() {
  if (submitting.value) return
  dialogStore.closeDialog({ key: DELETE_ACCOUNT_DIALOG_KEY })
}

function lockDismissal(locked: boolean) {
  submitting.value = locked
  dialogStore.updateDialog({
    key: DELETE_ACCOUNT_DIALOG_KEY,
    dialogComponentProps: {
      closable: !locked,
      dismissOnPointerDownOutside: !locked
    }
  })
}

async function onDelete() {
  if (!canSubmit.value) return
  if (needsFirebaseSignIn.value) {
    await askForFreshSignIn()
    return
  }
  lockDismissal(true)
  emailRejected.value = false
  const requester = authStore.userId
  const outcome = await requestAccountDeletion(typedEmail.value.trim())
  lockDismissal(false)

  if (authStore.userId !== requester) {
    dialogStore.closeDialog({ key: DELETE_ACCOUNT_DIALOG_KEY })
    return
  }

  switch (outcome.status) {
    case 'requested': {
      dialogStore.closeDialog({ key: DELETE_ACCOUNT_DIALOG_KEY })
      try {
        await authStore.logout()
      } catch (err) {
        reportError(err, {
          surface: 'auth',
          errorType: 'account_deletion_sign_out_failed'
        })
      }
      window.location.assign(
        router.resolve({ name: 'cloud-account-deleted' }).href
      )
      return
    }
    case 'recent_sign_in_required':
      await askForFreshSignIn()
      return
    case 'email_mismatch':
      emailRejected.value = true
      return
    case 'blocked':
      state.value = { kind: 'blocked', blockers: outcome.blockers }
      return
    case 'failed':
      toast.error(t('auth.deleteAccount.failed'), {
        description: outcome.message
      })
  }
}
</script>
