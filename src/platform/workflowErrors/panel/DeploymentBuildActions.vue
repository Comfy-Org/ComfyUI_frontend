<template>
  <div
    data-testid="deployment-build-actions"
    class="flex flex-col gap-2 px-2 pb-2"
  >
    <template v-if="changeSinceBootMessage">
      <p
        role="status"
        class="m-0 text-xs text-pretty text-muted-foreground"
        data-testid="deployment-build-changed"
      >
        {{ changeSinceBootMessage }}
      </p>
      <Button
        variant="secondary"
        size="md"
        class="w-full"
        data-testid="deployment-build-reload"
        :disabled="isSwitching"
        @click="reloadOntoCurrent()"
      >
        <i class="icon-[lucide--refresh-cw]" aria-hidden="true" />
        {{ $t('deploymentSwitcher.reload') }}
      </Button>
    </template>
    <RunningBuildLink
      v-else-if="runningBuild"
      :build="runningBuild"
      surface="deployment-build-actions"
    />
    <Button
      v-else-if="frameRequest"
      variant="inverted"
      size="md"
      class="w-full"
      data-testid="deployment-build-platform"
      @click="openFrame(frameRequest)"
    >
      {{ buildLabel }}
    </Button>
    <Button
      v-else
      variant="inverted"
      size="md"
      as="a"
      :href="buildUrl"
      target="_blank"
      :rel="platformLinkRel()"
      class="w-full no-underline"
      data-testid="deployment-build-platform"
    >
      {{ buildLabel }}
      <i class="icon-[lucide--square-arrow-out-up-right]" aria-hidden="true" />
    </Button>
  </div>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useEventListener } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { MissingModelGroup } from '@/platform/workflowErrors/missingModel/types'
import type { MissingPackGroup } from '@/platform/workflowErrors/panel/useErrorGroups'
import { DEPLOYMENT_LISTING_FOCUS_RETRY_MS } from '@/platform/workspace/api/deploymentListingTimeouts'
import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import { useDeploymentLabels } from '@/platform/workspace/composables/useDeploymentLabels'
import { useDeploymentSwitchGuard } from '@/platform/workspace/composables/useDeploymentSwitchGuard'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import type { PlatformFrameRequest } from '@/platform/workspace/platformFrame/platformFrameUrl'
import { preinstallRequest } from '@/platform/workspace/platformFrame/useDeploymentModelsFrame'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import {
  platformSurfaceLink,
  platformLinkRel,
  platformLinkWindowFeatures,
} from '@/platform/workspace/utils/platformLink'

import RunningBuildLink from './RunningBuildLink.vue'
import { useBuildInstall } from './useBuildInstall'
import { useRunningBuild } from './useRunningBuild'

const { deployment, missingPackGroups, missingModelGroups } = defineProps<{
  deployment: WorkspaceDeployment
  missingPackGroups: readonly MissingPackGroup[]
  missingModelGroups: readonly MissingModelGroup[]
}>()

const { t } = useI18n()
const deploymentPick = useDeploymentPickStore()
const { isSwitching } = storeToRefs(deploymentPick)
const { changeSinceBootMessage } = useDeploymentLabels()
const { reloadOntoCurrent } = useDeploymentSwitchGuard()

let lastListingRefreshAt = -Infinity
useEventListener(window, 'focus', () => {
  if (Date.now() - lastListingRefreshAt < DEPLOYMENT_LISTING_FOCUS_RETRY_MS)
    return
  lastListingRefreshAt = Date.now()
  void deploymentPick.load()
})

const platformFrames = usePlatformFrameStore()
const { lacksOnlyModels, lacksNothing } = useBuildInstall(
  () => missingPackGroups,
  () => missingModelGroups,
)

const frameRequest = computed<PlatformFrameRequest | null>(() => {
  if (lacksNothing.value || !platformFrames.isAvailable()) return null
  return lacksOnlyModels.value
    ? preinstallRequest(deployment.deployment_id)
    : {
        step: 'update',
        deploymentId: deployment.deployment_id,
        handsOverWorkflow: true,
      }
})

const buildLabel = computed(() => {
  if (frameRequest.value)
    return lacksOnlyModels.value
      ? t('rightSidePanel.addMissingModelsToBuild')
      : t('rightSidePanel.addMissingItems')
  return deployment.build_id
    ? t('rightSidePanel.editBuildOnPlatform')
    : t('rightSidePanel.openBuildsOnPlatform')
})

function openFrame(request: PlatformFrameRequest) {
  if (platformFrames.open(request, 'errors_panel')) return
  window.open(buildUrl.value, '_blank', platformLinkWindowFeatures())
}

const runningBuild = useRunningBuild(
  (build) => build.deploymentId === deployment.deployment_id,
)

const buildUrl = computed(() =>
  platformSurfaceLink(
    deployment.build_id
      ? `/profile/builds/${encodeURIComponent(deployment.build_id)}`
      : '/profile/builds',
    'deployment-build-actions',
  ),
)
</script>
