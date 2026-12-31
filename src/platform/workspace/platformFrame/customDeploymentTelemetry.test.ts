import { useTelemetry } from '@comfyorg/telemetry'
import { beforeEach, describe, expect, it, onTestFinished, vi } from 'vitest'

import { useFeatureFlags } from '@/composables/useFeatureFlags'
import type { FollowedBuild } from '@/platform/workspace/platformFrame/platformFrameBuild'
import { useTeamWorkspaceStore } from '@/platform/workspace/stores/teamWorkspaceStore'

import {
  trackBuildFailed,
  trackBuildOfferClicked,
  trackBuildOfferShown,
  trackDeploymentCreateClicked,
  trackDeploymentSwitchClicked,
  trackDeploymentDialogOpened,
  trackDeploymentLinkClicked,
  trackDeploymentLinkOpened,
} from './customDeploymentTelemetry'

vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/composables/useFeatureFlags'))

const BUILD: FollowedBuild = {
  kind: 'new',
  buildId: 'b-1',
  accountId: 'uid-ana',
  workspaceId: 'ws-1',
  deploymentId: 'dep-1',
  deploymentName: 'portrait-upscale',
  releaseId: 'r-1',
  version: 1,
  previousReleaseId: null,
  previousVersion: null,
  stage: 'building',
  progress: null,
  startedAt: 0,
}

function sent() {
  return vi
    .mocked(useTelemetry()!.trackCustomDeploymentEvent)
    .mock.calls.map(([event]) => event)
}

function flagOn(on: boolean) {
  Object.assign(useFeatureFlags().flags, {
    customDeploymentsEditorEnabled: on,
  })
}

beforeEach(() => {
  Object.assign(useTeamWorkspaceStore(), { activeWorkspaceId: 'ws-1' })
  flagOn(true)
})

describe('custom deployment funnel events', () => {
  it('sends Dialog opened with the way in and the step, and no workflow', () => {
    trackDeploymentDialogOpened(
      'set_up',
      { step: 'new', handsOverWorkflow: true },
      'ws-1',
    )

    expect(sent()).toEqual([
      {
        name: 'platform:editor_deploy_opened',
        properties: {
          entry: 'set_up',
          step: 'new',
          workspace_id: 'ws-1',
          deployment_id: null,
        },
      },
    ])
  })

  it('sends no Dialog opened for a frame that only follows a build', () => {
    trackDeploymentDialogOpened(
      'extensions',
      { step: 'follow', releaseId: 'r-1', version: 1 },
      'ws-1',
    )

    expect(sent()).toEqual([])
  })

  it('sends Create clicked with the ids the server events carry', () => {
    trackDeploymentCreateClicked(BUILD)

    expect(sent()).toEqual([
      {
        name: 'platform:deployment_create_clicked',
        properties: {
          kind: 'new',
          workspace_id: 'ws-1',
          deployment_id: 'dep-1',
          release_id: 'r-1',
          build_id: 'b-1',
          version: 1,
        },
      },
    ])
  })

  it.for(['build_on_platform', 'manage_deployments'] as const)(
    'sends a %s click with the workspace',
    (kind) => {
      trackDeploymentLinkClicked(kind)

      expect(sent()).toEqual([
        {
          name: 'platform:deployment_link_clicked',
          properties: { kind, workspace_id: 'ws-1' },
        },
      ])
    },
  )

  it('sends a link click once its default action went ahead', async () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const click = new MouseEvent('click', { cancelable: true })

    trackDeploymentLinkOpened(click, 'manage_deployments')
    expect(sent()).toEqual([])
    await vi.runAllTimersAsync()

    expect(sent()).toEqual([
      {
        name: 'platform:deployment_link_clicked',
        properties: { kind: 'manage_deployments', workspace_id: 'ws-1' },
      },
    ])
  })

  it('sends nothing for a link click whose default action was cancelled', async () => {
    vi.useFakeTimers()
    onTestFinished(() => {
      vi.useRealTimers()
    })
    const click = new MouseEvent('click', { cancelable: true })

    trackDeploymentLinkOpened(click, 'manage_deployments')
    click.preventDefault()
    await vi.runAllTimersAsync()

    expect(sent()).toEqual([])
  })

  it('sends nothing with the flag off', () => {
    flagOn(false)

    trackDeploymentDialogOpened('pencil', { step: 'update' }, 'ws-1')
    trackDeploymentCreateClicked(BUILD)
    trackDeploymentLinkClicked('manage_deployments')
    trackBuildOfferShown({
      surface: 'dialog',
      offer: 'create',
      basis: 'check',
    })
    trackDeploymentSwitchClicked('run_on', null)

    expect(sent()).toEqual([])
  })

  it('sends the Custom Build offer shown and clicked with its surface, offer and basis', () => {
    const offer = {
      surface: 'issues_toast',
      offer: 'create',
      basis: 'editor_missing_list',
    } as const

    trackBuildOfferShown(offer)
    trackBuildOfferClicked(offer)

    expect(sent()).toEqual([
      {
        name: 'platform:editor_build_offer_shown',
        properties: { ...offer, workspace_id: 'ws-1' },
      },
      {
        name: 'platform:editor_build_offer_clicked',
        properties: { ...offer, workspace_id: 'ws-1' },
      },
    ])
  })

  it('sends a deployment switch with where it was picked, and Comfy Cloud as its own target with a null deployment', () => {
    trackDeploymentSwitchClicked('build_offer', 'dep-1')
    trackDeploymentSwitchClicked('run_on', null)

    expect(sent()).toEqual([
      {
        name: 'platform:editor_deployment_switch_clicked',
        properties: {
          via: 'build_offer',
          to: 'deployment',
          deployment_id: 'dep-1',
          workspace_id: 'ws-1',
        },
      },
      {
        name: 'platform:editor_deployment_switch_clicked',
        properties: {
          via: 'run_on',
          to: 'comfy_cloud',
          deployment_id: null,
          workspace_id: 'ws-1',
        },
      },
    ])
  })

  it('sends Build failed with the failed step and the ids that join it to the builder events, and no empty deployment', () => {
    const sentNew = trackBuildFailed({ ...BUILD, deploymentId: '' }, 'build')
    const sentUpdate = trackBuildFailed(
      { ...BUILD, kind: 'update', releaseId: 'r-2', version: 2 },
      'deploy',
    )

    expect([sentNew, sentUpdate]).toEqual([true, true])
    expect(sent()).toEqual([
      {
        name: 'platform:editor_build_failed',
        properties: {
          kind: 'new',
          failed: 'build',
          workspace_id: 'ws-1',
          deployment_id: null,
          release_id: 'r-1',
          build_id: 'b-1',
          version: 1,
        },
      },
      {
        name: 'platform:editor_build_failed',
        properties: {
          kind: 'update',
          failed: 'deploy',
          workspace_id: 'ws-1',
          deployment_id: 'dep-1',
          release_id: 'r-2',
          build_id: 'b-1',
          version: 2,
        },
      },
    ])
  })

  it('says Build failed was not sent while the flag is off', () => {
    flagOn(false)

    expect(trackBuildFailed(BUILD, 'build')).toBe(false)
    expect(sent()).toEqual([])
  })
})
