<script setup lang="ts">
import { computed, ref } from 'vue'
import { useI18n } from 'vue-i18n'

import AppModeWidgetList from '@/components/builder/AppModeWidgetList.vue'
import Loader from '@/components/loader/Loader.vue'
import { blockForSignUp } from '@/platform/cloud/signedOutPreview/signUpGate'
import {
  saveLandingDraft,
  shareExample,
  useSharedAppLanding
} from '@/platform/cloud/signedOutPreview/sharedAppLanding'
import { isSignedOutPreview } from '@/platform/cloud/signedOutPreview/signedOutPreview'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'

const { t } = useI18n()
const landing = useSharedAppLanding()
const commandStore = useCommandStore()
const queueStore = useQueueStore()

const example = computed(() =>
  landing.value ? shareExample(landing.value.shareId) : undefined
)
const guest = isSignedOutPreview()
const starting = ref(false)
const running = computed(() => queueStore.runningTasks.length > 0)
const waiting = computed(() => queueStore.pendingTasks.length > 0)
const statusText = computed(() =>
  starting.value
    ? t('sharedAppLanding.starting')
    : running.value
      ? t('sharedAppLanding.running')
      : waiting.value
        ? t('sharedAppLanding.queued')
        : null
)

async function run() {
  if (blockForSignUp()) {
    saveLandingDraft()
    return
  }
  starting.value = true
  try {
    await commandStore.execute('Comfy.QueuePrompt', {
      metadata: { subscribe_to_run: false, trigger_source: 'linear' }
    })
    await queueStore.update()
  } finally {
    starting.value = false
  }
}
</script>
<template>
  <section
    class="absolute flex size-full flex-col bg-background"
    data-testid="shared-app-landing"
  >
    <header class="px-4 pt-4 pb-3">
      <h1 class="m-0 truncate text-xl font-semibold" v-text="landing?.title" />
    </header>
    <div class="min-h-0 flex-1 overflow-y-auto pb-28">
      <div
        :class="
          cn(
            'relative overflow-hidden rounded-2xl bg-black',
            example ? 'mx-auto aspect-square w-3/4' : 'mx-4 aspect-video'
          )
        "
      >
        <img
          v-if="example"
          :src="example.src"
          alt=""
          class="size-full object-contain"
          data-testid="shared-app-landing-example"
        />
        <span
          v-if="example"
          class="absolute top-2 left-2 rounded-full bg-black/60 px-2.5 py-1 text-xs text-white"
          v-text="t('sharedAppLanding.example', { model: example.model })"
        />
        <div
          v-if="statusText"
          role="status"
          data-testid="shared-app-landing-status"
          class="absolute inset-0 flex flex-col items-center justify-center gap-3 bg-black/75 px-6 text-center text-white"
        >
          <Loader size="md" />
          <span class="text-base font-semibold" v-text="statusText" />
        </div>
      </div>
      <div
        :class="
          cn(
            'mt-2 px-2 [&_[data-part=socket-row]]:hidden [&_textarea]:min-h-40',
            guest && '[&_[data-widget-type=combo]]:hidden'
          )
        "
        data-testid="shared-app-landing-inputs"
      >
        <AppModeWidgetList :inputs="landing?.inputs" mobile hide-actions />
      </div>
    </div>
    <footer
      class="absolute inset-x-0 bottom-0 border-t border-border/50 bg-background p-4 pb-6"
    >
      <Button
        variant="primary"
        class="h-14 w-full rounded-xl text-lg font-semibold"
        data-testid="shared-app-landing-run"
        :disabled="starting"
        @click="run"
      >
        <i class="icon-[lucide--play] size-5" aria-hidden="true" />
        {{ t('menu.run') }}
      </Button>
    </footer>
  </section>
</template>
