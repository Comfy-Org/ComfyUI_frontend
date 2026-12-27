<template>
  <div class="mt-8 flex w-full flex-col gap-4">
    <h1
      class="text-2xl/snug font-light text-primary-comfy-canvas sm:text-3xl/snug"
    >
      {{ t('workspaceSignIn.chooseAccount') }}
    </h1>
    <Message severity="warning">
      {{
        t(
          promotionStalled
            ? 'workspaceSignIn.reloadDetail'
            : desktopLaunch
              ? 'workspaceSignIn.desktopAccountDetail'
              : 'workspaceSignIn.failedDetail',
        )
      }}
    </Message>
    <Button
      v-if="continueLabel"
      variant="brand-ghost"
      size="brand"
      @click="continueWithCloudAccount"
    >
      {{ continueLabel }}
    </Button>
    <Button
      v-if="promotionStalled"
      variant="brand-solid"
      size="brand"
      @click="reload"
    >
      {{ t('workspaceSignIn.reload') }}
    </Button>
    <Button v-else variant="brand-solid" size="brand" @click="signIn">
      {{
        t(
          desktopLaunch
            ? 'workspaceSignIn.signInToAnotherAccount'
            : 'workspaceSignIn.signIn',
        )
      }}
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Message from '@comfyorg/design-system/message/Message'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'
import { useRoute, useRouter } from 'vue-router'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useCloudWebSessionStore } from '@/platform/auth/session/cloudWebSessionStore'
import {
  isWorkspaceAccountPromotionPending,
  isWorkspaceAccountPromotionStalled,
  resolveWorkspaceAccountChoice,
} from '@/platform/auth/session/workspaceSignInHandoff'
import { getSafePreviousFullPath } from '@/platform/cloud/onboarding/utils/previousFullPath'

const { t } = useI18n()
const route = useRoute()
const desktopLaunch = computed(() => route.query.desktopLaunch === '1')
const router = useRouter()
const { userEmail, isApiKeyLogin } = useCurrentUser()
const webSession = useCloudWebSessionStore()
const promotionStalled = computed(isWorkspaceAccountPromotionStalled)

function reload() {
  globalThis.location.reload()
}
const continueLabel = computed(() => {
  if (isWorkspaceAccountPromotionPending()) return undefined
  const { state } = webSession
  if (
    webSession.isActive() &&
    state.phase !== 'signed_in' &&
    (state.phase !== 'signed_out' || state.outcome === 'revoked')
  ) {
    return undefined
  }

  const email =
    state.phase === 'signed_in' ? state.session.user.email : userEmail.value
  if (email) return t('workspaceSignIn.continueWithAccount', { email })
  return isApiKeyLogin.value
    ? t('workspaceSignIn.continueWithApiKey')
    : undefined
})

async function continueWithCloudAccount() {
  if (!continueLabel.value) return
  resolveWorkspaceAccountChoice()
  await router.replace(getSafePreviousFullPath(route.query) ?? '/')
}

async function signIn() {
  await router.replace({
    name: 'cloud-login',
    query: { ...route.query, switchAccount: 'true' },
  })
}
</script>
