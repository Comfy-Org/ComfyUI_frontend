<script setup lang="ts">
import CreditBadge from '@comfyorg/design-system/badge/CreditBadge'
import Button from '@comfyorg/design-system/button/Button'
import Video from '@comfyorg/design-system/media/Video'
import { cn } from '@comfyorg/tailwind-utils'
import { onKeyStroke, usePreferredReducedMotion } from '@vueuse/core'
import { computed, nextTick, ref, watch } from 'vue'

import AgentConsentCard from '@/workbench/extensions/agent/components/agent/AgentConsentCard.vue'
import { useAgentConsentMiniStore } from '@/workbench/extensions/agent/stores/agent/agentConsentMiniStore'

const MORPH_MS = 220
const MORPH_EASE = 'cubic-bezier(0.2, 0, 0, 1)'

const miniStore = useAgentConsentMiniStore()
const offer = computed(() => miniStore.offer)
const expanded = ref(false)
const morphing = ref(false)
const shellRef = ref<HTMLElement>()
const contentRef = ref<HTMLElement>()
const reducedMotion = usePreferredReducedMotion()

watch(
  () => offer.value !== null,
  (open, wasOpen) => {
    if (open && !wasOpen) {
      expanded.value = false
      void nextTick(() => offer.value?.onShown())
    }
  },
)

async function morphTo(next: boolean): Promise<void> {
  const shell = shellRef.value
  if (!shell || morphing.value || expanded.value === next) return
  if (reducedMotion.value === 'reduce') {
    expanded.value = next
    await nextTick()
    contentRef.value?.animate([{ opacity: 0 }, { opacity: 1 }], {
      duration: MORPH_MS,
    })
    return
  }
  const from = shell.getBoundingClientRect()
  morphing.value = true
  expanded.value = next
  await nextTick()
  const to = contentRef.value?.getBoundingClientRect()
  if (!to) {
    morphing.value = false
    return
  }
  const animation = shell.animate(
    [
      { width: `${from.width}px`, height: `${from.height}px` },
      { width: `${to.width}px`, height: `${to.height}px` },
    ],
    { duration: MORPH_MS, easing: MORPH_EASE },
  )
  contentRef.value?.animate([{ opacity: 0 }, { opacity: 1 }], {
    duration: MORPH_MS,
    easing: MORPH_EASE,
  })
  await animation.finished.catch(() => {})
  morphing.value = false
}

function dismiss(): void {
  miniStore.close()
}

onKeyStroke('Escape', (event) => {
  if (!offer.value || !expanded.value || !offer.value.closable) return
  event.stopPropagation()
  void morphTo(false)
})
</script>

<template>
  <div
    v-if="offer"
    class="pointer-events-none absolute bottom-0 left-0 z-20 flex max-h-full max-w-full items-end"
  >
    <div
      ref="shellRef"
      data-testid="agent-consent-mini"
      :class="
        cn(
          'pointer-events-auto relative flex flex-col justify-end',
          morphing && 'overflow-hidden rounded-2xl bg-background shadow-lg',
        )
      "
    >
      <div ref="contentRef" class="w-max">
        <div
          v-if="!expanded"
          class="group relative flex w-64 flex-col gap-2.5 floating-panel p-2 pb-3"
        >
          <Button
            variant="textonly"
            size="unset"
            class="absolute inset-0 rounded-xl"
            :aria-label="$t('agent.consent.mini.expand')"
            @click="morphTo(true)"
          />
          <div class="pointer-events-none relative">
            <Video
              :sources="offer.props.videoSources"
              :poster-src="offer.props.posterSrc"
              autoplay
              muted
              loop
              plays-inline
              class="aspect-4/3 w-full rounded-lg object-cover"
            />
            <CreditBadge
              data-testid="agent-consent-paid-badge"
              class="absolute top-3.5 left-2 text-foreground shadow-sm"
              :text="$t('agent.consent.paidBadge')"
            />
          </div>
          <div
            class="pointer-events-none relative flex min-w-0 flex-col gap-0.5 px-1"
          >
            <p class="my-0 text-sm/5 font-medium text-foreground">
              {{ offer.props.title }}
            </p>
            <p class="my-0 text-xs/4 text-muted-foreground">
              {{ $t('agent.consent.mini.line') }}
            </p>
          </div>
          <Button
            variant="secondary"
            size="icon"
            class="absolute top-4 right-4 rounded-full"
            :aria-label="$t('agent.consent.mini.dismiss')"
            @click.stop="dismiss"
          >
            <i class="icon-[lucide--x]" />
          </Button>
        </div>

        <div v-else class="relative">
          <AgentConsentCard
            v-bind="offer.props"
            @accept="offer.onAccept()"
            @reject="offer.onReject()"
          />
          <Button
            v-if="offer.closable"
            variant="secondary"
            size="icon"
            class="absolute top-4 right-4 rounded-full"
            :aria-label="$t('agent.consent.mini.collapse')"
            @click="morphTo(false)"
          >
            <i class="icon-[lucide--x]" />
          </Button>
        </div>
      </div>
    </div>
  </div>
</template>
