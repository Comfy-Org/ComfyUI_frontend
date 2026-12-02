import { useAssetDownloadStore } from '@/platform/assets/stores/assetDownloadStore'
import type { FollowedBuild } from '@/platform/workspace/platformFrame/platformFrameBuild'
import type { FrameMessage } from '@/platform/workspace/platformFrame/platformFrameMessages'

function addsModels(build: FollowedBuild): build is FollowedBuild & {
  models: string[]
} {
  return (build.models?.length ?? 0) > 0
}

export function showBuildModels(build: FollowedBuild): boolean {
  if (!addsModels(build)) return false
  useAssetDownloadStore().trackBuildModels(
    build.releaseId,
    build.models,
    build.stage === 'deploying'
      ? { kind: 'deploying' }
      : {
          kind: 'building',
          ...build.progress
        }
  )
  return true
}

export function reflectInBuildModels(
  build: FollowedBuild,
  message: FrameMessage
) {
  if (!addsModels(build)) return
  const rows = useAssetDownloadStore()
  switch (message.type) {
    case 'build-progress':
      rows.updateBuildModels(build.releaseId, {
        status: 'running',
        buildStep: { kind: 'building', step: message.step, of: message.of }
      })
      return
    case 'deploy-sent':
      rows.updateBuildModels(build.releaseId, {
        status: 'running',
        buildStep: { kind: 'deploying' }
      })
      return
    case 'deployment-ready':
      rows.updateBuildModels(build.releaseId, { status: 'completed' })
      return
    case 'build-failed':
    case 'deploy-failed':
      rows.updateBuildModels(build.releaseId, {
        status: 'failed',
        error: message.reason
      })
      return
    default:
      return
  }
}

export function finishBuildModels(build: FollowedBuild) {
  if (!addsModels(build)) return
  useAssetDownloadStore().updateBuildModels(build.releaseId, {
    status: 'completed'
  })
}

export function dropBuildModels(build: FollowedBuild | null) {
  if (!build || !addsModels(build)) return
  useAssetDownloadStore().dropBuildModels(build.releaseId)
}
