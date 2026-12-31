<template>
  <Dialog
    v-if="session"
    :open="!isHidden"
    :unmount-on-hide="false"
    @update:open="dismissWhenClosed"
  >
    <DialogPortal>
      <DialogOverlay v-if="!isHidden" />
      <DialogContent
        :key="session.id"
        :aria-describedby="undefined"
        size="full"
        :class="
          cn(
            'overflow-hidden',
            isLimitShown || followsBuild
              ? [
                  // fallow-ignore-next-line css-token-drift
                  'max-h-[min(64rem,calc(100dvh-3rem))]',
                  // fallow-ignore-next-line css-token-drift
                  'min-h-[min(12rem,calc(100dvh-3rem))]',
                  'max-w-180',
                ]
              : isPreinstall
                ? [
                    // fallow-ignore-next-line css-token-drift
                    'max-h-[min(32.5rem,calc(100dvh-3rem))]',
                    // fallow-ignore-next-line css-token-drift
                    'min-h-[min(12rem,calc(100dvh-3rem))]',
                    'max-w-180',
                  ]
                : [
                    'inset-6 m-auto size-auto max-w-280 translate-none',
                    // fallow-ignore-next-line css-token-drift
                    'max-h-[min(64rem,calc(100dvh-3rem))]',
                    // fallow-ignore-next-line css-token-drift
                    'min-h-[min(12rem,calc(100dvh-3rem))]',
                  ],
          )
        "
        :style="fittedHeight"
        data-testid="platform-frame-host"
        @pointer-down-outside="keepOpenOnOutsidePointer"
      >
        <DialogTitle class="sr-only">
          {{ title }}
        </DialogTitle>
        <span
          ref="frameStart"
          tabindex="0"
          class="sr-only"
          data-testid="platform-frame-start"
          @focus="wrapBackToClose"
        />
        <iframe
          ref="frame"
          :src="session.url"
          :title="title"
          :sandbox="PLATFORM_FRAME_SANDBOX"
          autofocus
          class="size-full border-0"
          data-testid="platform-frame"
        />
        <div
          v-show="isUnanswered"
          role="status"
          class="absolute inset-0 flex flex-col items-center justify-center gap-4 bg-background p-6 text-center"
          data-testid="platform-frame-unanswered"
        >
          <p class="m-0 text-sm text-muted-foreground">
            {{ $t('platformFrame.unanswered') }}
          </p>
          <Button
            variant="inverted"
            size="lg"
            as="a"
            :href="platformUrl"
            target="_blank"
            :rel="platformLinkRel()"
            class="no-underline"
            @click="openOnPlatform"
          >
            {{ $t('platformFrame.openOnPlatform') }}
            <i
              class="icon-[lucide--square-arrow-out-up-right]"
              aria-hidden="true"
            />
          </Button>
        </div>
        <Button
          ref="closeButton"
          variant="muted-textonly"
          size="icon"
          :aria-label="$t('g.close')"
          class="absolute top-3 right-3 z-20"
          @click="closeFromButton"
          @keydown.tab="enterFrame"
        >
          <i class="icon-[lucide--x]" aria-hidden="true" />
        </Button>
      </DialogContent>
    </DialogPortal>
  </Dialog>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import Dialog from '@comfyorg/design-system/dialog/Dialog'
import DialogContent from '@comfyorg/design-system/dialog/DialogContent'
import DialogOverlay from '@comfyorg/design-system/dialog/DialogOverlay'
import DialogPortal from '@comfyorg/design-system/dialog/DialogPortal'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'
import { cn } from '@comfyorg/tailwind-utils'
import { unrefElement, useEventListener } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed, useTemplateRef, watch } from 'vue'
import { useI18n } from 'vue-i18n'

import { customDeploymentCreateUrl } from '@/platform/workspace/customDeploymentPitch'
import {
  PLATFORM_FRAME_SANDBOX,
  usePlatformFrameStore,
} from '@/platform/workspace/platformFrame/platformFrameStore'
import { handOverWorkflowOnClick } from '@/platform/workspace/platformWorkflowHandoff'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import {
  platformLinkRel,
  platformSurfaceLink,
} from '@/platform/workspace/utils/platformLink'

const store = usePlatformFrameStore()
const pickStore = useDeploymentPickStore()
const {
  session,
  contentHeight,
  isLimitShown,
  isSignedOut,
  isUnanswered,
  isHidden,
  followsBuild,
} = storeToRefs(store)
const frame = useTemplateRef<HTMLIFrameElement>('frame')
const frameStart = useTemplateRef('frameStart')
const closeButton = useTemplateRef('closeButton')
const { t } = useI18n()
const isPreinstall = computed(
  () =>
    session.value?.request.step === 'preinstall' && !session.value.shownStep,
)
const fitsContentHeight = computed(
  () =>
    isLimitShown.value ||
    isPreinstall.value ||
    followsBuild.value ||
    session.value?.request.step === 'update',
)
const PREINSTALL_OPENING_HEIGHT = '12rem'
const fittedHeight = computed(() => {
  if (!fitsContentHeight.value) return undefined
  if (contentHeight.value !== null)
    return { height: `${contentHeight.value}px` }
  const opensSmall =
    (isPreinstall.value || followsBuild.value) &&
    !isLimitShown.value &&
    !isSignedOut.value
  return opensSmall ? { height: PREINSTALL_OPENING_HEIGHT } : undefined
})
const title = computed(() =>
  isPreinstall.value
    ? t('platformFrame.preinstallTitle')
    : t('platformFrame.title'),
)
const platformUrl = computed(() => {
  const deploymentId = session.value?.request.deploymentId
  if (!deploymentId) return customDeploymentCreateUrl('custom-deployment-card')
  return platformSurfaceLink(
    `/profile/deployments/${encodeURIComponent(deploymentId)}`,
    'custom-deployment-card',
  )
})

watch(
  frame,
  (element) => {
    const frameWindow = element?.contentWindow
    if (frameWindow) store.attach(frameWindow)
  },
  { flush: 'post' },
)

watch(
  () => store.isResumable(),
  (resumable) => {
    if (resumable) store.followListed()
  },
  { immediate: true },
)

watch(
  () => pickStore.deployments,
  () => store.followListed(),
)

useEventListener(window, 'pagehide', (event) => {
  if (!event.persisted) store.reportBuilderExit('page_unload')
})

function closeFromButton() {
  store.reportBuilderExit('close_button')
  store.dismiss()
}

function dismissWhenClosed(open: boolean) {
  if (open) return
  store.reportBuilderExit('dismissed')
  store.dismiss()
}

function enterFrame(event: KeyboardEvent) {
  if (!event.shiftKey) frameStart.value?.focus()
}

function wrapBackToClose(event: FocusEvent) {
  const close = unrefElement(closeButton)
  if (event.relatedTarget !== close) close?.focus()
}

function keepOpenOnOutsidePointer(event: Event) {
  event.preventDefault()
}

const handsOverToNewBuild = computed(() => {
  const request = session.value?.request
  return !!request?.handsOverWorkflow && !request.deploymentId
})

function openOnPlatform(event: MouseEvent) {
  store.reportBuilderExit('open_on_platform')
  if (handsOverToNewBuild.value)
    handOverWorkflowOnClick(event, 'custom-deployment-card')
  store.dismiss()
}
</script>
