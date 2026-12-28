import { useAssetDownloadStore } from '@/platform/assets/stores/assetDownloadStore'
import type {
  BuildModelStep,
  BuildModelUpdate,
} from '@/platform/assets/stores/assetDownloadStore'
import type { FollowedBuild } from '@/platform/workspace/platformFrame/platformFrameBuild'
import type { FrameMessage } from '@/platform/workspace/platformFrame/platformFrameMessages'

function addsModels(build: FollowedBuild): build is FollowedBuild & {
  models: string[]
} {
  return (build.models?.length ?? 0) > 0
}

function stepOf(build: FollowedBuild): BuildModelStep {
  return build.stage === 'deploying'
    ? { kind: 'deploying' }
    : {
        kind: 'building',
        ...(build.progress && {
          step: build.progress.step,
          of: build.progress.of,
        }),
      }
}

function rowUpdateFor(
  build: FollowedBuild,
  message: FrameMessage,
): BuildModelUpdate | null {
  if (message.type === 'build-failed' || message.type === 'deploy-failed')
    return { status: 'failed', error: message.reason }
  if (message.type === 'deployment-ready' || build.stage === 'finishing')
    return { status: 'completed' }
  if (build.stage === 'failed') return null
  return { status: 'running', buildStep: stepOf(build) }
}

export function showBuildModels(build: FollowedBuild): boolean {
  if (!addsModels(build)) return false
  useAssetDownloadStore().trackBuildModels(
    build.releaseId,
    build.models,
    stepOf(build),
  )
  return true
}

export function reflectInBuildModels(
  build: FollowedBuild,
  message: FrameMessage,
) {
  if (!addsModels(build)) return
  const update = rowUpdateFor(build, message)
  if (update) useAssetDownloadStore().updateBuildModels(build.releaseId, update)
}

export function finishBuildModels(build: FollowedBuild) {
  if (!addsModels(build)) return
  useAssetDownloadStore().updateBuildModels(build.releaseId, {
    status: 'completed',
  })
}

export function dropBuildModels(build: FollowedBuild | null) {
  if (!build || !addsModels(build)) return
  useAssetDownloadStore().dropBuildModels(build.releaseId)
}

export function forgetBuildModels(releaseId?: string) {
  useAssetDownloadStore().forgetBuildModels(releaseId)
}
