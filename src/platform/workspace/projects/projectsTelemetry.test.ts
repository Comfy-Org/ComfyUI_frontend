import { useTelemetry } from '@comfyorg/telemetry'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'

import {
  countBucket,
  trackCopyOpened,
  trackCreateBlockedShown,
  trackManageProjectClicked,
  trackOwnerNoticeViewed,
  trackProjectActionRefused,
  trackProjectActionRefusedFromError,
  trackProjectCreated,
  trackProjectSwitched,
  trackProjectSwitcherOpened,
  trackProjectUpdated,
  trackRunTargetFallbackApplied,
  trackRunTargetRepicked,
  trackRunTargetUnavailable,
  trackUnsavedDialogResolved,
  trackUpgradeClicked,
  trackWorkflowCopied,
  trackWorkflowDeleted,
} from './projectsTelemetry'

vi.mock(import('@comfyorg/telemetry'))

function sent() {
  return vi
    .mocked(useTelemetry()!.trackProjectsEvent)
    .mock.calls.map(([event]) => event)
}

function setProjectsAvailable(available: boolean) {
  useProjectsStore().available = available
}

beforeEach(() => {
  setProjectsAvailable(true)
})

describe('countBucket', () => {
  it.for([
    [-1, '0'],
    [0, '0'],
    [1, '1'],
    [2, '2-5'],
    [5, '2-5'],
    [6, '6-20'],
    [20, '6-20'],
    [21, '21+'],
    [100, '21+'],
  ] as const)('maps %i to %s', ([count, expected]) => {
    expect(countBucket(count)).toBe(expected)
  })
})

describe('projects telemetry events', () => {
  it('sends projects:switcher_opened with bucketed project count', () => {
    trackProjectSwitcherOpened(4)

    expect(sent()).toEqual([
      {
        name: 'projects:switcher_opened',
        properties: {
          project_count_bucket: '2-5',
        },
      },
    ])
  })

  it('sends projects:project_switched with default flags, unsaved flag, and outcome', () => {
    trackProjectSwitched({
      to_default: false,
      from_default: true,
      had_unsaved: true,
      outcome: 'switched',
    })

    expect(sent()).toEqual([
      {
        name: 'projects:project_switched',
        properties: {
          to_default: false,
          from_default: true,
          had_unsaved: true,
          outcome: 'switched',
        },
      },
    ])
  })

  it('sends projects:unsaved_dialog_resolved with choice and bucketed unsaved count', () => {
    trackUnsavedDialogResolved('save_and_switch', 2)

    expect(sent()).toEqual([
      {
        name: 'projects:unsaved_dialog_resolved',
        properties: {
          choice: 'save_and_switch',
          unsaved_count_bucket: '2-5',
        },
      },
    ])
  })

  it('sends projects:project_created with outcome, default-name flag, and bucketed member count', () => {
    trackProjectCreated({
      outcome: 'succeeded',
      nameLeftDefault: true,
      memberCount: 7,
    })

    expect(sent()).toEqual([
      {
        name: 'projects:project_created',
        properties: {
          outcome: 'succeeded',
          name_left_default: true,
          member_count_bucket: '6-20',
        },
      },
    ])
  })

  it('adds the failure kind to a failed projects:project_created', () => {
    trackProjectCreated({
      outcome: 'failed',
      nameLeftDefault: false,
      memberCount: 0,
      failureKind: 'limit_reached',
    })

    expect(sent()).toEqual([
      {
        name: 'projects:project_created',
        properties: {
          outcome: 'failed',
          name_left_default: false,
          member_count_bucket: '0',
          failure_kind: 'limit_reached',
        },
      },
    ])
  })

  it('sends projects:project_updated with outcome and optional failure kind', () => {
    trackProjectUpdated({ outcome: 'succeeded' })
    trackProjectUpdated({ outcome: 'failed', failureKind: 'name_taken' })

    expect(sent()).toEqual([
      {
        name: 'projects:project_updated',
        properties: { outcome: 'succeeded' },
      },
      {
        name: 'projects:project_updated',
        properties: { outcome: 'failed', failure_kind: 'name_taken' },
      },
    ])
  })

  it('sends projects:create_blocked_shown with the reason', () => {
    trackCreateBlockedShown('frozen')

    expect(sent()).toEqual([
      {
        name: 'projects:create_blocked_shown',
        properties: { reason: 'frozen' },
      },
    ])
  })

  it('sends projects:upgrade_clicked with the surface and whether plans opened', () => {
    trackUpgradeClicked('limit_notice', 'unavailable')

    expect(sent()).toEqual([
      {
        name: 'projects:upgrade_clicked',
        properties: { surface: 'limit_notice', outcome: 'unavailable' },
      },
    ])
  })

  it('sends projects:manage_project_clicked with no properties', () => {
    trackManageProjectClicked()

    expect(sent()).toEqual([
      {
        name: 'projects:manage_project_clicked',
      },
    ])
  })

  it('sends projects:workflow_copied with outcome and destination default flag', () => {
    trackWorkflowCopied({
      outcome: 'failed',
      destinationIsDefault: true,
    })

    expect(sent()).toEqual([
      {
        name: 'projects:workflow_copied',
        properties: {
          outcome: 'failed',
          destination_is_default: true,
        },
      },
    ])
  })

  it('sends projects:copy_opened with outcome', () => {
    trackCopyOpened('not_found')

    expect(sent()).toEqual([
      {
        name: 'projects:copy_opened',
        properties: {
          outcome: 'not_found',
        },
      },
    ])
  })

  it('sends projects:workflow_deleted with restorable flag', () => {
    trackWorkflowDeleted(true)

    expect(sent()).toEqual([
      {
        name: 'projects:workflow_deleted',
        properties: {
          restorable: true,
        },
      },
    ])
  })

  it('sends projects:owner_notice_viewed even when Projects is not yet available', () => {
    setProjectsAvailable(false)

    trackOwnerNoticeViewed()

    expect(sent()).toEqual([
      {
        name: 'projects:owner_notice_viewed',
      },
    ])
  })

  it('sends projects:action_refused for refused codes and ignores other errors', () => {
    trackProjectActionRefused('project_frozen', 'project_form')
    trackProjectActionRefusedFromError(
      new WorkspaceApiError('Forbidden', 403, 'permission_denied'),
      'workflows',
    )
    trackProjectActionRefusedFromError(
      new WorkspaceApiError('Not permitted', 400, 'deployment_not_permitted'),
      'deployments',
    )
    trackProjectActionRefusedFromError(
      new WorkspaceApiError('Not found', 404, 'not_found'),
      'workflows',
    )
    trackProjectActionRefusedFromError(new Error('network'), 'workflow_copy')

    expect(sent()).toEqual([
      {
        name: 'projects:action_refused',
        properties: {
          code: 'project_frozen',
          surface: 'project_form',
        },
      },
      {
        name: 'projects:action_refused',
        properties: {
          code: 'permission_denied',
          surface: 'workflows',
        },
      },
      {
        name: 'projects:action_refused',
        properties: {
          code: 'deployment_not_permitted',
          surface: 'deployments',
        },
      },
    ])
  })

  it('sends projects:run_target_repicked with source, bucketed option count, and outcome', () => {
    trackRunTargetRepicked({
      source: 'dialog',
      optionCount: 3,
      outcome: 'picked',
    })

    expect(sent()).toEqual([
      {
        name: 'projects:run_target_repicked',
        properties: {
          source: 'dialog',
          option_count_bucket: '2-5',
          outcome: 'picked',
        },
      },
    ])
  })

  it('sends projects:run_target_fallback_applied with no properties', () => {
    trackRunTargetFallbackApplied()

    expect(sent()).toEqual([{ name: 'projects:run_target_fallback_applied' }])
  })

  it('sends projects:run_target_unavailable_shown with the reason', () => {
    trackRunTargetUnavailable('nothing_allowed')

    expect(sent()).toEqual([
      {
        name: 'projects:run_target_unavailable_shown',
        properties: { reason: 'nothing_allowed' },
      },
    ])
  })

  it('sends nothing for projectsStore-gated events when Projects is off', () => {
    setProjectsAvailable(false)

    trackProjectSwitcherOpened(3)
    trackProjectSwitched({
      to_default: false,
      from_default: true,
      had_unsaved: false,
      outcome: 'switched',
    })
    trackUnsavedDialogResolved('stay', 1)
    trackProjectCreated({
      outcome: 'succeeded',
      nameLeftDefault: false,
      memberCount: 0,
    })
    trackProjectUpdated({ outcome: 'succeeded' })
    trackCreateBlockedShown('limit_reached')
    trackUpgradeClicked('blocked_dialog', 'opened')
    trackManageProjectClicked()
    trackWorkflowCopied({
      outcome: 'succeeded',
      destinationIsDefault: false,
    })
    trackCopyOpened('opened')
    trackWorkflowDeleted(true)
    trackProjectActionRefused('permission_denied', 'project_form')
    trackRunTargetRepicked({
      source: 'auto',
      optionCount: 1,
      outcome: 'picked',
    })
    trackRunTargetFallbackApplied()
    trackRunTargetUnavailable('pick_gone')
    trackProjectActionRefusedFromError(
      new WorkspaceApiError('Frozen', 403, 'project_frozen'),
      'workflows',
    )

    expect(sent()).toEqual([])
  })
})
