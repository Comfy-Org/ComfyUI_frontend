<template>
  <DeploymentDialogFrame
    data-testid="deploy-setup-card"
    @dismiss="emit('dismiss')"
  >
    <div v-if="!missing?.length" class="p-2">
      <Video
        :sources="videoSources"
        :poster-src="posterSrc"
        autoplay
        muted
        loop
        plays-inline
        :playback-labels="{ play: $t('g.play'), pause: $t('g.pause') }"
        class="aspect-video w-full rounded-lg object-cover"
      >
        <template #fallback>
          <div
            class="grid aspect-video w-full place-items-center rounded-lg bg-secondary"
          >
            <span
              class="grid size-16 place-items-center rounded-full border border-foreground/30 bg-foreground/10"
              aria-hidden="true"
            >
              <i class="icon-[lucide--play] size-6" />
            </span>
          </div>
        </template>
      </Video>
    </div>

    <section
      :class="
        cn(
          'flex flex-col gap-7 px-6 pt-5 pb-6 @xl:px-9 @xl:pb-8',
          missing?.length && 'pt-9',
        )
      "
    >
      <div class="flex flex-col gap-3">
        <DialogTitle
          :class="cn('my-0 text-xl @xl:text-2xl', missing?.length && 'pr-8')"
        >
          {{ title ?? $t('openOnCloud.deploySetupDialog.title') }}
        </DialogTitle>
        <MissingItemsTable
          v-if="missing?.length"
          data-testid="deploy-setup-missing"
          :rows="missing"
        />
        <div
          :id="dialogRoot?.descriptionId"
          class="flex flex-col gap-3 text-sm/5 text-muted-foreground"
          aria-live="polite"
        >
          <p class="my-0">
            {{ body ?? $t('openOnCloud.deploySetupDialog.body') }}
          </p>
          <ul class="my-0 flex list-none flex-col gap-2 p-0">
            <li
              v-for="point in points ?? buildPoints"
              :key="point"
              class="flex items-start gap-2.5 text-foreground/75"
            >
              <i
                class="mt-0.75 icon-[lucide--check] size-3.5 text-muted-foreground"
                aria-hidden="true"
              />
              {{ point }}
            </li>
          </ul>
          <p v-if="note" class="my-0">
            {{ note }}
          </p>
        </div>
        <DeploymentDocsLink class="@xl:hidden" />
      </div>

      <footer
        class="flex flex-col-reverse gap-2.5 @xl:flex-row @xl:items-center @xl:justify-end"
      >
        <DeploymentDocsLink class="hidden @xl:mr-auto @xl:inline-flex" />
        <slot name="actions">
          <Button
            variant="secondary"
            size="lg"
            class="w-full no-underline @xl:w-auto"
            as="a"
            :href="platformUrl"
            target="_blank"
            :rel="platformLinkRel()"
            @click="openPlatform"
            @auxclick.middle="openPlatform($event, false)"
          >
            {{ $t('deployToComfyApi.deployOnPlatform') }}
            <i
              class="icon-[lucide--square-arrow-out-up-right]"
              aria-hidden="true"
            />
          </Button>
          <DeploySetupAgentMenu @done="emit('done')" />
        </slot>
      </footer>
    </section>
  </DeploymentDialogFrame>
</template>

<script setup lang="ts">
import { injectDialogRootContext } from 'reka-ui'
import { computed, onScopeDispose, ref } from 'vue'
import { useI18n } from 'vue-i18n'
import type { ComponentProps } from 'vue-component-type-helpers'

import Video from '@comfyorg/design-system/media/Video'
import Button from '@comfyorg/design-system/button/Button'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'
import { cn } from '@comfyorg/tailwind-utils'
import { useTelemetry } from '@comfyorg/telemetry'
import { createJourneyId } from '@/platform/billing/utils/checkoutJourney'
import { handsPopupsToSystemBrowser } from '@/platform/distribution/desktopBrowser'
import DeploySetupAgentMenu from '@/platform/openOnCloud/components/DeploySetupAgentMenu.vue'
import { useRunOnCloudHandoff } from '@/platform/openOnCloud/useRunOnCloudHandoff'
import { useToast } from '@/components/ui/toast/toastStore'
import type { MissingItemsRow } from '@/platform/workspace/customDeploymentPitch'
import MissingItemsTable from '@/platform/workspace/components/MissingItemsTable.vue'
import DeploymentDialogFrame from '@/platform/workspace/components/DeploymentDialogFrame.vue'
import DeploymentDocsLink from '@/platform/workspace/components/DeploymentDocsLink.vue'
import { handOverWorkflowOnClick } from '@/platform/workspace/platformWorkflowHandoff'
import {
  platformSurfaceLink,
  platformLinkRel,
  platformLinkWindowFeatures,
} from '@/platform/workspace/utils/platformLink'

const {
  videoSources = [],
  posterSrc = '',
  title,
  missing,
  body,
  points,
  note,
  initialCorrelationId,
} = defineProps<{
  videoSources?: ComponentProps<typeof Video>['sources']
  posterSrc?: string
  title?: string
  missing?: readonly MissingItemsRow[]
  body?: string
  points?: string[]
  note?: string
  initialCorrelationId?: string
}>()

const emit = defineEmits<{
  done: []
  dismiss: []
  platformClicked: []
}>()

const { t } = useI18n()
const dialogRoot = injectDialogRootContext(null)
const buildPoints = [
  t('openOnCloud.deploySetupDialog.pointNodes'),
  t('openOnCloud.deploySetupDialog.pointGpu'),
  t('openOnCloud.deploySetupDialog.pointPricing'),
]
const correlationId = ref(initialCorrelationId ?? createJourneyId())
function platformUrlFor(id: string): string {
  return platformSurfaceLink(
    '/profile/deploy?onboarding=custom_comfy_cloud',
    'deploy-setup-card',
    id,
  )
}
const platformUrl = computed(() => platformUrlFor(correlationId.value))

function trackPlatformClick(id: string) {
  useTelemetry()?.trackUiButtonClicked({
    button_id: 'run_on_cloud_platform_clicked',
    element_group: 'run_on_cloud',
    correlation_id: id,
  })
  emit('platformClicked')
}

function startNextHandoff() {
  setTimeout(() => {
    correlationId.value = createJourneyId()
  })
}

const { needsSave, saveActiveWorkflow } = useRunOnCloudHandoff()

const toast = useToast()
let isActive = true
onScopeDispose(() => {
  isActive = false
})

function openSavedPlatform(url: string): boolean {
  if (handsPopupsToSystemBrowser()) {
    window.open(url, '_blank', platformLinkWindowFeatures())
    return true
  }
  const tab = window.open('', '_blank')
  if (!tab) return false
  tab.opener = null
  const link = tab.document.createElement('a')
  link.href = url
  link.rel = platformLinkRel()
  tab.document.body.append(link)
  link.click()
  return true
}

let saving = false

async function openPlatform(event: MouseEvent, closes = true) {
  if (saving) {
    event.preventDefault()
    return
  }
  const id = correlationId.value
  trackPlatformClick(id)
  if (closes && handOverWorkflowOnClick(event, 'deploy-setup-card', id)) {
    startNextHandoff()
    emit('done')
    return
  }
  if (!needsSave()) {
    startNextHandoff()
    if (closes) emit('done')
    return
  }
  event.preventDefault()
  saving = true
  let saved: boolean
  try {
    saved = await saveActiveWorkflow()
  } finally {
    saving = false
    startNextHandoff()
  }
  if (!saved || !isActive) return
  const opened = openSavedPlatform(platformUrlFor(id))
  if (!opened) {
    useTelemetry()?.trackRunOnCloudEvent({
      name: 'app:run_on_cloud_platform_tab_blocked',
      properties: { correlation_id: id },
    })
    toast.info(t('openOnCloud.deploySetupDialog.platformTabBlocked'))
    return
  }
  if (closes) emit('done')
}
</script>
