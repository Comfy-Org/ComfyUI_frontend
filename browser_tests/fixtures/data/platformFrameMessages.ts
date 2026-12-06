import type { FrameMessage } from '@/platform/workspace/platformFrame/platformFrameMessages'

import {
  NEW_DEPLOYMENT,
  QA_DEPLOYMENT,
  QA_RELEASE_V2
} from '@e2e/fixtures/data/deploymentListing'

type BuildStarted = Extract<FrameMessage, { type: 'build-started' }>

export const NEW_BUILD: BuildStarted = {
  type: 'build-started',
  kind: 'new',
  buildId: '5f0c1a10-0000-4000-8000-0000000000b2',
  releaseId: NEW_DEPLOYMENT.release_id,
  version: 1,
  deploymentId: '',
  deploymentName: 'qa-new-deployment'
}

export const VERSION_UPDATE: BuildStarted = {
  type: 'build-started',
  kind: 'update',
  buildId: '5f0c1a10-0000-4000-8000-0000000000b1',
  releaseId: QA_RELEASE_V2,
  version: 2,
  deploymentId: QA_DEPLOYMENT.deployment_id,
  deploymentName: 'qa-extensions-test'
}

export function buildProgress(
  build: BuildStarted,
  step: number,
  label: string
): FrameMessage {
  return {
    type: 'build-progress',
    releaseId: build.releaseId,
    step,
    of: 7,
    label
  }
}

export function deploySent(
  build: BuildStarted,
  deploymentId: string
): FrameMessage {
  return { type: 'deploy-sent', releaseId: build.releaseId, deploymentId }
}

export function deploymentReady(
  build: BuildStarted,
  deploymentId: string
): FrameMessage {
  return { type: 'deployment-ready', deploymentId, releaseId: build.releaseId }
}

export function buildFailed(build: BuildStarted, reason: string): FrameMessage {
  return { type: 'build-failed', releaseId: build.releaseId, reason }
}
