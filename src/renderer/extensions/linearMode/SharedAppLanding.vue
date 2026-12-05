<script setup lang="ts">
import { computed, ref, toValue } from 'vue'
import { useI18n } from 'vue-i18n'

import AppModeWidgetList from '@/components/builder/AppModeWidgetList.vue'
import Loader from '@/components/loader/Loader.vue'
import { blockForSignUp } from '@/platform/cloud/signedOutPreview/signUpGate'
import {
  saveLandingDraft,
  useSharedAppLanding
} from '@/platform/cloud/signedOutPreview/sharedAppLanding'
import { isSignedOutPreview } from '@/platform/cloud/signedOutPreview/signedOutPreview'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useQueueStore } from '@/platform/queue/stores/queueStore'
import MediaOutputPreview from '@/renderer/extensions/linearMode/MediaOutputPreview.vue'
import SharedAppLandingExample from '@/renderer/extensions/linearMode/SharedAppLandingExample.vue'
import { getMediaType } from '@/renderer/extensions/linearMode/mediaTypes'
import { useOutputHistory } from '@/renderer/extensions/linearMode/useOutputHistory'
import Button from '@comfyorg/design-system/button/Button'
import { cn } from '@comfyorg/tailwind-utils'
import { resultItemUrl } from '@/utils/resultItemUrl'

const { t } = useI18n()
const landing = useSharedAppLanding()
const commandStore = useCommandStore()
const queueStore = useQueueStore()
const guest = isSignedOutPreview()
const history = guest ? null : useOutputHistory()

const failedExampleSrc = ref<string>()
const stillAspect = ref<{ still: string; aspect: string }>()
const example = computed(() => {
  const shown = landing.value?.example
  return shown && shown.src !== failedExampleSrc.value ? shown : undefined
})
const exampleAspect = computed(() => {
  const size = example.value?.size
  if (size) return `${size.width} / ${size.height}`
  const measured = stillAspect.value
  return measured && measured.still === example.value?.still
    ? measured.aspect
    : undefined
})
function hideExample(src: string) {
  failedExampleSrc.value = src
}
function sizeFromStill(still: string, aspect: string) {
  stillAspect.value = { still, aspect }
}
const result = computed(() => {
  if (!history) return undefined
  for (const asset of toValue(history.outputs.items)) {
    const output = history.allOutputs(asset).at(0)
    if (output) return output
  }
  return undefined
})
const boxStyle = computed(() =>
  !result.value && exampleAspect.value
    ? { aspectRatio: exampleAspect.value }
    : undefined
)
const resultVideoSrc = computed(() =>
  result.value && getMediaType(result.value) === 'video'
    ? resultItemUrl(result.value)
    : undefined
)
const resultImageSrc = computed(() =>
  result.value && getMediaType(result.value) === 'images'
    ? resultItemUrl(result.value)
    : undefined
)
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
    class="absolute flex size-full flex-col items-center bg-background"
    data-testid="shared-app-landing"
  >
    <div
      class="flex min-h-0 w-full max-w-120 flex-1 flex-col overflow-y-auto pb-28 lg:max-w-360 lg:flex-row lg:gap-8 lg:overflow-visible lg:p-8"
    >
      <div
        data-testid="shared-app-landing-media"
        :class="
          cn(
            'relative shrink-0 overflow-hidden rounded-2xl bg-black lg:m-0 lg:aspect-auto! lg:w-auto lg:min-w-0 lg:flex-1 lg:bg-background',
            example || result
              ? 'mx-auto aspect-square w-3/4'
              : 'mx-4 aspect-video'
          )
        "
        :style="boxStyle"
      >
        <video
          v-if="resultVideoSrc"
          :src="resultVideoSrc"
          autoplay
          muted
          loop
          playsinline
          controls
          class="size-full object-contain"
          data-testid="shared-app-landing-result-video"
        />
        <img
          v-else-if="resultImageSrc"
          :src="resultImageSrc"
          alt=""
          class="size-full object-contain"
          data-testid="shared-app-landing-result-image"
        />
        <MediaOutputPreview
          v-else-if="result"
          :output="result"
          mobile
          class="size-full object-contain"
          data-testid="shared-app-landing-result"
        />
        <SharedAppLandingExample
          v-else-if="example"
          :example="example"
          @failed="hideExample"
          @still-size="sizeFromStill"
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
        class="contents lg:flex lg:min-h-0 lg:w-105 lg:shrink-0 lg:flex-col"
        data-testid="shared-app-landing-panel"
      >
        <header
          class="sticky top-0 z-10 order-first w-full shrink-0 bg-background px-4 pt-4 pb-3 lg:static lg:order-none lg:p-0 lg:pb-4"
        >
          <h1
            class="m-0 truncate text-xl font-semibold lg:overflow-visible lg:text-2xl lg:whitespace-normal"
            v-text="landing?.title"
          />
          <p
            v-if="landing?.description"
            class="m-0 mt-1 line-clamp-3 text-sm text-muted-foreground"
            data-testid="shared-app-landing-description"
            v-text="landing.description"
          />
        </header>
        <div
          :class="
            cn(
              'mt-2 shrink-0 px-2 **:data-[part=socket-row]:hidden lg:mt-0 lg:min-h-0 lg:flex-1 lg:shrink lg:overflow-y-auto lg:px-0 [&_textarea]:min-h-40',
              guest && '**:data-[widget-type=combo]:hidden'
            )
          "
          data-testid="shared-app-landing-inputs"
        >
          <AppModeWidgetList :inputs="landing?.inputs" mobile hide-actions />
        </div>
        <footer
          class="absolute inset-x-0 bottom-0 flex justify-center border-t border-border/50 bg-background p-4 pb-6 lg:static lg:shrink-0 lg:border-0 lg:bg-transparent lg:p-0 lg:pt-4"
        >
          <Button
            variant="primary"
            class="h-14 w-full max-w-md rounded-xl text-lg font-semibold lg:max-w-none"
            data-testid="shared-app-landing-run"
            :disabled="starting"
            @click="run"
          >
            <i class="icon-[lucide--play] size-5" aria-hidden="true" />
            {{ t('menu.run') }}
          </Button>
        </footer>
      </div>
    </div>
  </section>
</template>
