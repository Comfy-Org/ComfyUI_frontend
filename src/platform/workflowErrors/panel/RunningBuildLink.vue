<template>
  <Button
    variant="secondary"
    size="md"
    as="a"
    :href="url"
    target="_blank"
    :rel="platformLinkRel()"
    class="isolate w-full overflow-hidden no-underline"
    data-testid="deployment-build-running"
  >
    <DeploymentSwitcherRowFill
      :percent="progress.percent"
      :pulse="progress.deploying"
    />
    <span class="truncate" :title="label">{{ label }}</span>
    <span v-if="timeLeft" class="text-muted-foreground">
      {{ timeLeft }}
    </span>
    <i class="icon-[lucide--square-arrow-out-up-right]" aria-hidden="true" />
  </Button>
</template>

<script setup lang="ts">
import Button from '@comfyorg/design-system/button/Button'
import { useTimestamp } from '@vueuse/core'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import DeploymentSwitcherRowFill from '@/platform/workspace/components/DeploymentSwitcherRowFill.vue'
import type { FollowedBuild } from '@/platform/workspace/platformFrame/platformFrameBuild'
import { buildRowProgress } from '@/platform/workspace/platformFrame/platformFrameBuild'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'
import type { PlatformLinkSurface } from '@/platform/workspace/utils/platformLink'
import {
  platformLinkRel,
  platformSurfaceLink,
} from '@/platform/workspace/utils/platformLink'

const { build, surface } = defineProps<{
  build: FollowedBuild
  surface: PlatformLinkSurface
}>()

const { t } = useI18n()
const platformFrames = usePlatformFrameStore()
const now = useTimestamp({ interval: 30_000 })

const isFollowed = computed(() => build === platformFrames.build)
const progress = computed(() => {
  const row = buildRowProgress(build, now.value)
  return isFollowed.value ? row : { ...row, percent: 0, deploying: false }
})
const label = computed(() =>
  t(
    build.stage !== 'building'
      ? 'rightSidePanel.deployingVersion'
      : 'rightSidePanel.buildingVersion',
    { version: build.version },
  ),
)
const timeLeft = computed(() =>
  progress.value.minutesLeft
    ? t('deploymentSwitcher.minutesLeft', {
        count: progress.value.minutesLeft,
      })
    : '',
)
const url = computed(() => {
  const path: `/${string}` =
    isFollowed.value && build.stage !== 'building' && build.deploymentId
      ? `/profile/deployments/${encodeURIComponent(build.deploymentId)}`
      : `/profile/builds/${encodeURIComponent(build.buildId)}/releases/${encodeURIComponent(build.releaseId)}`
  return platformSurfaceLink(path, surface)
})
</script>
