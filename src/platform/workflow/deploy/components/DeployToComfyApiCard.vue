<template>
  <DefineDocsLink>
    <Button
      variant="link"
      size="link"
      class="w-fit"
      as="a"
      :href="docsUrl"
      target="_blank"
      rel="noopener noreferrer"
    >
      {{ $t('deployToComfyApi.readDocs') }}
      <i aria-hidden="true" class="icon-[lucide--square-arrow-out-up-right]" />
    </Button>
  </DefineDocsLink>

  <div
    class="@container w-[min(640px,calc(100vw-2rem))] max-sm:h-full max-sm:w-full"
  >
    <div
      data-testid="deploy-to-comfy-api-card"
      class="relative max-h-[85dvh] overflow-y-auto rounded-2xl border bg-background shadow-2xl max-sm:h-full max-sm:max-h-none max-sm:rounded-none max-sm:border-0 max-sm:shadow-none"
    >
      <Button
        variant="muted-textonly"
        size="icon"
        :aria-label="$t('g.close')"
        class="absolute top-3 right-3 z-20"
        @click="emit('dismiss')"
      >
        <i class="icon-[lucide--x]" />
      </Button>

      <div class="p-2">
        <Video
          :sources="videoSources"
          :poster-src="posterSrc"
          autoplay
          muted
          loop
          plays-inline
          :playback-labels="{ play: $t('g.play'), pause: $t('g.pause') }"
          data-testid="deploy-to-comfy-api-video"
          class="aspect-video w-full rounded-lg object-cover"
        >
          <template #fallback>
            <div
              data-testid="deploy-to-comfy-api-video-placeholder"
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

      <section class="flex flex-col gap-9 p-6 @xl:gap-6 @xl:p-9">
        <div class="flex flex-col gap-4">
          <DialogTitle class="my-0 text-xl @xl:text-2xl">
            {{ $t('deployToComfyApi.title') }}
          </DialogTitle>
          <p class="my-0 text-sm/5 text-muted-foreground">
            {{ $t('deployToComfyApi.body') }}
          </p>
          <p
            class="my-0 text-sm/5 text-muted-foreground"
            data-testid="deploy-to-comfy-api-summary"
          >
            {{ summary }}
          </p>
          <ReuseDocsLink class="@xl:hidden" />
        </div>

        <footer
          class="flex flex-col-reverse gap-2.5 @xl:flex-row @xl:items-center @xl:justify-end"
        >
          <ReuseDocsLink class="hidden @xl:mr-auto @xl:inline-flex" />
          <Button
            variant="secondary"
            size="lg"
            class="w-full @xl:w-auto"
            data-testid="deploy-to-comfy-api-agent"
            :loading="isCopying"
            @click="copyAgentBrief"
          >
            <template v-if="copied">
              <i class="icon-[lucide--check]" aria-hidden="true" />
              {{ $t('deployToComfyApi.copied') }}
            </template>
            <template v-else>
              <i class="icon-[lucide--copy]" aria-hidden="true" />
              {{ $t('deployToComfyApi.deployWithAgent') }}
            </template>
          </Button>
          <DeployInstallationButton
            v-if="deploysInstallation"
            @opened="emit('done')"
          />
          <Button
            v-else
            variant="inverted"
            size="lg"
            class="w-full @xl:w-auto"
            as="a"
            :href="platformUrl"
            target="_blank"
            :rel="platformLinkRel()"
            data-testid="deploy-to-comfy-api-platform"
            @click="emit('done')"
          >
            {{ $t('deployToComfyApi.deployOnPlatform') }}
          </Button>
        </footer>
      </section>
    </div>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'
import Video from '@comfyorg/design-system/media/Video'
import { useTelemetry } from '@comfyorg/telemetry'
import { createReusableTemplate } from '@vueuse/core'
import { computed } from 'vue'
import type { ComponentProps } from 'vue-component-type-helpers'
import { useI18n } from 'vue-i18n'

import { useExternalLink } from '@/composables/useExternalLink'
import DeployInstallationButton from '@/platform/workflow/deploy/components/DeployInstallationButton.vue'
import { useAgentHandoff } from '@/platform/workflow/deploy/composables/useAgentHandoff'
import { useBriefCopy } from '@/platform/workspace/composables/useBriefCopy'
import {
  platformSurfaceLink,
  platformLinkRel,
} from '@/platform/workspace/utils/platformLink'

const {
  videoSources = [],
  posterSrc = '',
  deploysInstallation = false,
} = defineProps<{
  videoSources?: ComponentProps<typeof Video>['sources']
  posterSrc?: string
  deploysInstallation?: boolean
}>()

const emit = defineEmits<{
  done: []
  dismiss: []
}>()

defineOptions({ inheritAttrs: false })

const { t } = useI18n()
const { buildDocsUrl } = useExternalLink()
const { captureInputs, copyBrief } = useAgentHandoff()
const [DefineDocsLink, ReuseDocsLink] = createReusableTemplate()
const { isCopying, copied, copyWith } = useBriefCopy()

function copyAgentBrief() {
  useTelemetry()?.trackUiButtonClicked({
    button_id: 'deploy_to_comfy_api_agent_clicked',
    element_group: 'deploy_to_comfy_api',
  })
  return copyWith(copyBrief)
}

const docsUrl = buildDocsUrl('/development/overview', {
  campaign: 'deploy_card',
  includeLocale: true,
})
const inputs = captureInputs()
const platformUrl = computed(() =>
  platformSurfaceLink(
    '/profile/deploy?onboarding=comfy_api',
    'deploy-to-comfy-api-card',
  ),
)

const summary = computed(() =>
  [
    t('deployToComfyApi.summaryPacks', inputs.nodePacks.length),
    t('deployToComfyApi.summaryModels', inputs.models.length),
    t('deployToComfyApi.summaryClasses', inputs.nodeClasses.length),
  ].join(' · '),
)
</script>
