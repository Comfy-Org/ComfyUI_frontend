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
    <Button
      v-else-if="runningBuild"
      variant="secondary"
      size="md"
      as="a"
      :href="runningBuildUrl"
      target="_blank"
      :rel="platformLinkRel()"
      class="isolate w-full overflow-hidden no-underline"
      data-testid="deployment-build-running"
    >
      <DeploymentSwitcherRowFill
        :percent="runningProgress.percent"
        :pulse="runningProgress.deploying"
      />
      <span class="truncate">{{ runningLabel }}</span>
      <span v-if="runningTimeLeft" class="text-muted-foreground">
        {{ runningTimeLeft }}
      </span>
      <i class="icon-[lucide--square-arrow-out-up-right]" aria-hidden="true" />
    </Button>
    <template v-else>
      <Button
        variant="inverted"
        size="md"
        as="a"
        :href="buildUrl"
        target="_blank"
        :rel="platformLinkRel()"
        class="w-full no-underline"
        data-testid="deployment-build-platform"
        @click="openFrameOnClick"
      >
        {{ buildLabel }}
        <i
          v-if="!frameRequest"
          class="icon-[lucide--square-arrow-out-up-right]"
          aria-hidden="true"
        />
      </Button>
    </template>
  </div>
</template>

<script setup lang="ts">
import { useEventListener, useTimestamp } from '@vueuse/core'
import { storeToRefs } from 'pinia'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import type { MissingPackGroup } from '@/platform/workflowErrors/panel/useErrorGroups'
import Button from '@comfyorg/design-system/button/Button'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { MissingModelGroup } from '@/platform/workflowErrors/missingModel/types'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import { DEPLOYMENT_LISTING_FOCUS_RETRY_MS } from '@/platform/workspace/api/deploymentListingTimeouts'
import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import { useDeploymentLabels } from '@/platform/workspace/composables/useDeploymentLabels'
import { useDeploymentSwitchGuard } from '@/platform/workspace/composables/useDeploymentSwitchGuard'
import DeploymentSwitcherRowFill from '@/platform/workspace/components/DeploymentSwitcherRowFill.vue'
import {
  buildRowProgress,
  isInFlight,
  isStale
} from '@/platform/workspace/platformFrame/platformFrameBuild'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import type { PlatformFrameRequest } from '@/platform/workspace/platformFrame/platformFrameUrl'
import { openPlatformFrameOnClick } from '@/platform/workspace/platformFrame/platformFrameWaysIn'
import { preinstallRequest } from '@/platform/workspace/platformFrame/useDeploymentModelsFrame'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import {
  platformSurfaceLink,
  platformLinkRel
} from '@/platform/workspace/utils/platformLink'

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
const workflows = useWorkflowStore()
const missingNodes = useMissingNodesErrorStore()
const workflowLacksNodes = computed(
  () =>
    missingPackGroups.length > 0 ||
    missingNodes.missingNodesError !== null ||
    !!workflows.activeWorkflow?.pendingWarnings?.missingNodeTypes?.length
)
const lacksOnlyModels = computed(
  () => !workflowLacksNodes.value && missingModelGroups.length > 0
)
const lacksNothing = computed(
  () => !workflowLacksNodes.value && missingModelGroups.length === 0
)

const frameRequest = computed<PlatformFrameRequest | null>(() => {
  if (lacksNothing.value || !platformFrames.isAvailable()) return null
  return lacksOnlyModels.value
    ? preinstallRequest(deployment.deployment_id)
    : {
        step: 'update',
        deploymentId: deployment.deployment_id,
        handsOverWorkflow: true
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

function openFrameOnClick(event: MouseEvent) {
  if (!frameRequest.value) return
  openPlatformFrameOnClick(event, frameRequest.value, 'errors_panel')
}

const now = useTimestamp({ interval: 30_000 })
const runningBuild = computed(() => {
  const followed = platformFrames.build ? [platformFrames.build] : []
  return (
    [...followed, ...platformFrames.parkedBuilds].find(
      (build) =>
        isInFlight(build) &&
        !isStale(build, now.value) &&
        build.deploymentId === deployment.deployment_id
    ) ?? null
  )
})
const isRunningFollowed = computed(
  () =>
    runningBuild.value !== null && runningBuild.value === platformFrames.build
)
const runningProgress = computed(() =>
  runningBuild.value && isRunningFollowed.value
    ? buildRowProgress(runningBuild.value, now.value)
    : { percent: 0, minutesLeft: null, deploying: false }
)
const runningLabel = computed(() =>
  t(
    runningBuild.value && runningBuild.value.stage !== 'building'
      ? 'rightSidePanel.deployingVersion'
      : 'rightSidePanel.buildingVersion',
    { version: runningBuild.value?.version ?? '' }
  )
)
const runningTimeLeft = computed(() =>
  runningProgress.value.minutesLeft
    ? t('deploymentSwitcher.minutesLeft', {
        count: runningProgress.value.minutesLeft
      })
    : ''
)
const runningBuildUrl = computed(() => {
  const build = runningBuild.value
  if (!build) return undefined
  const path: `/${string}` =
    isRunningFollowed.value && build.stage !== 'building'
      ? `/profile/deployments/${encodeURIComponent(build.deploymentId)}`
      : `/profile/builds/${encodeURIComponent(build.buildId)}/releases/${encodeURIComponent(build.releaseId)}`
  return platformSurfaceLink(path, 'deployment-build-actions')
})

const buildUrl = computed(() =>
  platformSurfaceLink(
    deployment.build_id
      ? `/profile/builds/${encodeURIComponent(deployment.build_id)}`
      : '/profile/builds',
    'deployment-build-actions'
  )
)
</script>
