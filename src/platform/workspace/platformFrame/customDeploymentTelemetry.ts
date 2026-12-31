import { useTelemetry } from '@comfyorg/telemetry'
import type {
  BuilderExitReason,
  CustomDeploymentEntry,
  CustomDeploymentFailedStep,
  CustomDeploymentLink,
  CustomDeploymentOfferBasis,
  CustomDeploymentOfferKind,
  CustomDeploymentOfferSurface,
  CustomDeploymentSwitchVia,
  CustomDeploymentTelemetryEvent,
} from '@comfyorg/telemetry/types'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type { FollowedBuild } from '@/platform/workspace/platformFrame/platformFrameBuild'
import type { BuilderState } from '@/platform/workspace/platformFrame/platformFrameMessages'
import type { PlatformFrameRequest } from '@/platform/workspace/platformFrame/platformFrameUrl'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

function isTracked(): boolean {
  return useFeatureFlags().flags.customDeploymentsEditorEnabled
}

function send(event: CustomDeploymentTelemetryEvent) {
  if (!isTracked()) return
  useTelemetry()?.trackCustomDeploymentEvent(event)
}

export function trackDeploymentDialogOpened(
  entry: CustomDeploymentEntry,
  request: PlatformFrameRequest,
  workspaceId: string | null,
) {
  if (request.step === 'follow') return
  send({
    name: 'platform:editor_deploy_opened',
    properties: {
      entry,
      step: request.step,
      workspace_id: workspaceId,
      deployment_id: request.deploymentId ?? null,
    },
  })
}

export function trackBuilderExit(
  entry: CustomDeploymentEntry,
  workspaceId: string | null,
  reason: BuilderExitReason,
  state: BuilderState | undefined,
) {
  send({
    name: 'platform:editor_deploy_exited',
    properties: {
      entry,
      workspace_id: workspaceId,
      builder_session_id: state?.sessionId ?? null,
      reason,
      had_user_action: state?.acted ?? null,
      continued: state?.continued ?? null,
      cloud_compatibility: state?.compatibility ?? 'unknown',
      guidance_shown: state?.guidance ?? 'none',
    },
  })
}

export function trackDeploymentCreateClicked(build: FollowedBuild) {
  send({
    name: 'platform:deployment_create_clicked',
    properties: {
      kind: build.kind,
      workspace_id: build.workspaceId,
      deployment_id: build.deploymentId,
      release_id: build.releaseId,
      build_id: build.buildId,
      version: build.version,
    },
  })
}

export function trackDeploymentLinkClicked(kind: CustomDeploymentLink) {
  send({
    name: 'platform:deployment_link_clicked',
    properties: {
      kind,
      workspace_id: useTeamWorkspaceStore().activeWorkspaceId ?? null,
    },
  })
}

export function trackDeploymentLinkOpened(
  event: MouseEvent,
  kind: CustomDeploymentLink,
) {
  setTimeout(() => {
    if (!event.defaultPrevented) trackDeploymentLinkClicked(kind)
  })
}

/** What a Custom Build offer showed and why: from the check, the editor's own missing list, or a workspace with no builds. */
export interface BuildOfferShown {
  surface: CustomDeploymentOfferSurface
  offer: CustomDeploymentOfferKind
  basis: CustomDeploymentOfferBasis
}

function offerProperties(shown: BuildOfferShown) {
  return {
    ...shown,
    workspace_id: useTeamWorkspaceStore().activeWorkspaceId ?? null,
  }
}

export function trackBuildOfferShown(shown: BuildOfferShown) {
  send({
    name: 'platform:editor_build_offer_shown',
    properties: offerProperties(shown),
  })
}

export function trackBuildOfferClicked(shown: BuildOfferShown) {
  send({
    name: 'platform:editor_build_offer_clicked',
    properties: offerProperties(shown),
  })
}

export function trackDeploymentSwitchClicked(
  via: CustomDeploymentSwitchVia,
  deploymentId: string | null,
) {
  send({
    name: 'platform:editor_deployment_switch_clicked',
    properties: {
      via,
      to: deploymentId === null ? 'comfy_cloud' : 'deployment',
      deployment_id: deploymentId,
      workspace_id: useTeamWorkspaceStore().activeWorkspaceId ?? null,
    },
  })
}

/** Sends Build failed for a build or deploy the editor tells the user failed; false when the event is off and nothing was sent. */
export function trackBuildFailed(
  build: FollowedBuild,
  failed: CustomDeploymentFailedStep,
): boolean {
  if (!isTracked()) return false
  send({
    name: 'platform:editor_build_failed',
    properties: {
      kind: build.kind,
      failed,
      workspace_id: build.workspaceId,
      deployment_id: build.deploymentId || null,
      release_id: build.releaseId,
      build_id: build.buildId,
      version: build.version,
    },
  })
  return true
}
