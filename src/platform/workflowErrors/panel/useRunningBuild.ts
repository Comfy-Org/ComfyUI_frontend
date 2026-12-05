import { useTimestamp } from '@vueuse/core'
import { computed } from 'vue'

import type { FollowedBuild } from '@/platform/workspace/platformFrame/platformFrameBuild'
import {
  isInFlight,
  isStale
} from '@/platform/workspace/platformFrame/platformFrameBuild'
import { usePlatformFrameStore } from '@/platform/workspace/platformFrame/platformFrameStore'

const RECHECK_MS = 30_000

export function useRunningBuild(
  matches: (build: FollowedBuild) => boolean,
  { includeParked = true }: { includeParked?: boolean } = {}
) {
  const platformFrames = usePlatformFrameStore()
  const now = useTimestamp({ interval: RECHECK_MS })
  return computed(() => {
    const followed = platformFrames.build ? [platformFrames.build] : []
    return (
      [...followed, ...(includeParked ? platformFrames.parkedBuilds : [])].find(
        (build) =>
          isInFlight(build) && !isStale(build, now.value) && matches(build)
      ) ?? null
    )
  })
}
