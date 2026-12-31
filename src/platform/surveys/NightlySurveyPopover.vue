<template>
  <Teleport v-if="hasOpenedOnce" to="body">
    <Transition
      appear
      enter-active-class="transition duration-300 ease-out"
      enter-from-class="translate-x-full opacity-0"
      enter-to-class="translate-x-0 opacity-100"
      leave-active-class="transition duration-300 ease-in"
      leave-from-class="translate-x-0 opacity-100"
      leave-to-class="translate-x-full opacity-0"
    >
      <div
        v-show="openModel"
        data-testid="nightly-survey-popover"
        class="fixed right-4 bottom-4 z-toast w-80 rounded-lg border border-border/50 bg-background p-4 shadow-lg"
      >
        <div class="mb-2 flex items-center justify-end">
          <Button
            variant="muted-textonly"
            size="icon-sm"
            :aria-label="t('g.close')"
            @click="handleDismiss"
          >
            <i class="icon-[lucide--x]" />
          </Button>
        </div>

        <div class="min-h-75">
          <TypeformEmbed :typeform-id="config.typeformId" auto-resize />
        </div>

        <div
          class="mt-3 flex items-center gap-2"
          :class="mode === 'eligible' ? 'justify-center' : 'justify-end'"
        >
          <Button
            v-if="mode === 'eligible'"
            variant="textonly"
            size="sm"
            @click="handleDismiss"
          >
            {{ t('nightlySurvey.notNow') }}
          </Button>
          <Button variant="muted-textonly" size="sm" @click="handleOptOut">
            {{ t('nightlySurvey.dontAskAgain') }}
          </Button>
        </div>
      </div>
    </Transition>
  </Teleport>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { computed, nextTick, onUnmounted, ref, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import {
  defaultSurveyDeliveryDeps,
  gateSurveyDelivery,
} from '@/platform/messaging/surveyDelivery'

import { isSurveyActive } from './surveyActivity'
import TypeformEmbed from './TypeformEmbed.vue'
import type { FeatureSurveyConfig } from './useSurveyEligibility'
import { useSurveyEligibility } from './useSurveyEligibility'
import { isTypeformIdValid } from './useTypeformEmbed'

const { config, mode = 'eligible' } = defineProps<{
  config: FeatureSurveyConfig
  /**
   * `eligible` (default): auto-opens after threshold + delay, marks seen on
   * show, renders "Not Now" button. Used by the global controller for
   * floating surveys.
   * `manual`: parent drives visibility via `v-model:open`. Feature site
   * decides when to mark seen / dismiss. Used by inline-CTA surveys.
   */
  mode?: 'eligible' | 'manual'
}>()

const openModel = defineModel<boolean>('open', { default: false })

const emit = defineEmits<{
  shown: []
  dismissed: []
  optedOut: []
}>()

const { t } = useI18n()

const { isEligible, delayMs, markSurveyShown, optOut } = useSurveyEligibility(
  () => config,
)

const hasOpenedOnce = ref(openModel.value)

// Teleport stays mounted after the first open so the Typeform iframe
// persists across consumer-side lifecycle changes.
watch(openModel, (open) => {
  if (open) hasOpenedOnce.value = true
})

let showTimeout: ReturnType<typeof setTimeout> | null = null

const wantedFeature = ref<string | null>(null)
const delivery = gateSurveyDelivery(
  computed(() => (mode === 'eligible' ? wantedFeature.value : null)),
  defaultSurveyDeliveryDeps(),
)

watch(
  isEligible,
  (eligible) => {
    if (mode !== 'eligible') return
    if (!eligible) {
      if (showTimeout) {
        clearTimeout(showTimeout)
        showTimeout = null
      }
      if (!openModel.value) wantedFeature.value = null
      return
    }

    if (openModel.value || showTimeout || wantedFeature.value) return

    showTimeout = setTimeout(() => {
      showTimeout = null
      if (!isTypeformIdValid(config.typeformId)) return
      if (!isSurveyActive(config)) return
      if (openModel.value) return
      wantedFeature.value = config.featureId
    }, delayMs.value)
  },
  { immediate: true },
)

watch(delivery.allowed, async (allowed) => {
  if (mode !== 'eligible') return
  if (allowed === null) {
    if (wantedFeature.value) openModel.value = false
    return
  }
  if (allowed !== wantedFeature.value || openModel.value) return
  if (!isSurveyActive(config)) {
    // Not shown yet: dropping the wanted feature lets the gate cancel the
    // attempt and free the slot. dismiss() only ends shown deliveries.
    wantedFeature.value = null
    return
  }
  openModel.value = true
  await nextTick()
  delivery.confirmShown()
  if (delivery.allowed.value !== allowed) return
  markSurveyShown()
  emit('shown')
})

onUnmounted(() => {
  if (showTimeout) {
    clearTimeout(showTimeout)
  }
  delivery.stop()
})

function endDelivery() {
  delivery.dismiss()
  wantedFeature.value = null
}

function handleDismiss() {
  if (showTimeout) {
    clearTimeout(showTimeout)
    showTimeout = null
  }
  endDelivery()
  openModel.value = false
  emit('dismissed')
}

function handleOptOut() {
  optOut()
  if (showTimeout) {
    clearTimeout(showTimeout)
    showTimeout = null
  }
  endDelivery()
  openModel.value = false
  emit('optedOut')
}
</script>
