<template>
  <Button
    variant="secondary"
    size="sm"
    :loading="offer.kind === 'checking'"
    data-testid="error-overlay-custom-build"
    :title="
      offer.kind === 'switch'
        ? t(
            'errorOverlay.switchBuildTo',
            { build: offer.buildName },
            { escapeParameter: false }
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
import { useI18n } from 'vue-i18n'

import Button from '@comfyorg/design-system/button/Button'
import type { IssuesToastBuildOffer } from '@/platform/workspace/composables/useIssuesToastBuildOffer'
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
    basis: offer.kind === 'create' ? offer.basis : 'check'
  }
}

watchBuildOfferShown(shown)

function open() {
  const current = shown()
  if (current) trackBuildOfferClicked(current)
  emit('open')
}
</script>
