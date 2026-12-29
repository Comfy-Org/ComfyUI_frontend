<template>
  <Button
    ref="button"
    variant="secondary"
    size="sm"
    :loading="offer.kind === 'checking'"
    data-testid="error-overlay-custom-build"
    :title="
      offer.kind === 'switch'
        ? t(
            'errorOverlay.switchBuildTo',
            { build: offer.buildName },
            { escapeParameter: false },
          )
        : undefined
    "
    @click="open"
  >
    {{
      offer.kind === 'switch'
        ? t('errorOverlay.switchBuild')
        : offer.kind === 'checking'
          ? t('errorOverlay.checkingBuilds')
          : t('errorOverlay.createCustomBuild')
    }}
  </Button>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { unrefElement } from '@vueuse/core'
import { onBeforeUnmount, onMounted, useTemplateRef } from 'vue'
import { useI18n } from 'vue-i18n'

import type { IssuesToastBuildOffer } from '@/platform/workspace/composables/useIssuesToastBuildOffer'
import { issuesToastBuildOfferButton } from '@/platform/workspace/issuesToastBuildOfferButton'
import { trackBuildOfferClicked } from '@/platform/workspace/platformFrame/customDeploymentTelemetry'
import type { BuildOfferShown } from '@/platform/workspace/platformFrame/customDeploymentTelemetry'
import { watchBuildOfferShown } from '@/platform/workspace/platformFrame/watchBuildOfferShown'

const { offer } = defineProps<{ offer: IssuesToastBuildOffer }>()

const emit = defineEmits<{ open: [] }>()

const { t } = useI18n()

function shown(): BuildOfferShown | null {
  if (offer.kind === 'checking') return null
  return {
    surface: 'issues_toast',
    offer: offer.kind,
    basis: offer.kind === 'create' ? offer.basis : 'check',
  }
}

watchBuildOfferShown(shown)

function open() {
  const current = shown()
  if (current) trackBuildOfferClicked(current)
  emit('open')
}

const button = useTemplateRef('button')

onMounted(() => {
  const element = unrefElement(button)
  issuesToastBuildOfferButton.value =
    element instanceof HTMLElement ? element : null
})

onBeforeUnmount(() => {
  if (issuesToastBuildOfferButton.value === unrefElement(button))
    issuesToastBuildOfferButton.value = null
})
</script>
