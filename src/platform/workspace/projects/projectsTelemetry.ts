import { useTelemetry } from '@comfyorg/telemetry'
import type {
  ProjectActionRefusedCode,
  ProjectActionRefusedSurface,
  ProjectCopyOpenOutcome,
  ProjectCountBucket,
  ProjectCreateBlockedReason,
  ProjectFailureKind,
  ProjectMutationOutcome,
  ProjectRunTargetRepickOutcome,
  ProjectRunTargetRepickSource,
  ProjectRunTargetUnavailableReason,
  ProjectSwitchOutcome,
  ProjectUnsavedDialogChoice,
  ProjectUpgradeOutcome,
  ProjectUpgradeSurface,
  ProjectsTelemetryEvent,
} from '@comfyorg/telemetry/types'

import { WorkspaceApiError } from '@/platform/remote/ingest/ingestApiError'
import { useProjectsStore } from '@/platform/workspace/projects/projectsStore'

const REFUSED_CODES: ReadonlySet<string> = new Set<ProjectActionRefusedCode>([
  'permission_denied',
  'project_frozen',
  'deployment_not_permitted',
])

function isProjectActionRefusedCode(
  code: string | undefined,
): code is ProjectActionRefusedCode {
  return code !== undefined && REFUSED_CODES.has(code)
}

function send(event: ProjectsTelemetryEvent): void {
  if (!useProjectsStore().available) return
  useTelemetry()?.trackProjectsEvent(event)
}

export function countBucket(count: number): ProjectCountBucket {
  if (count <= 0) return '0'
  if (count === 1) return '1'
  if (count <= 5) return '2-5'
  if (count <= 20) return '6-20'
  return '21+'
}

export function trackProjectSwitcherOpened(projectCount: number): void {
  send({
    name: 'projects:switcher_opened',
    properties: {
      project_count_bucket: countBucket(projectCount),
    },
  })
}

export function trackProjectSwitched(properties: {
  to_default: boolean
  from_default: boolean
  had_unsaved: boolean
  outcome: ProjectSwitchOutcome
}): void {
  send({
    name: 'projects:project_switched',
    properties,
  })
}

export function trackUnsavedDialogResolved(
  choice: ProjectUnsavedDialogChoice,
  unsavedCount: number,
): void {
  send({
    name: 'projects:unsaved_dialog_resolved',
    properties: {
      choice,
      unsaved_count_bucket: countBucket(unsavedCount),
    },
  })
}

export function trackProjectCreated({
  outcome,
  nameLeftDefault,
  memberCount,
  failureKind,
}: {
  outcome: ProjectMutationOutcome
  nameLeftDefault: boolean
  memberCount: number
  failureKind?: ProjectFailureKind
}): void {
  send({
    name: 'projects:project_created',
    properties: {
      outcome,
      name_left_default: nameLeftDefault,
      member_count_bucket: countBucket(memberCount),
      ...(failureKind && { failure_kind: failureKind }),
    },
  })
}

export function trackProjectUpdated({
  outcome,
  failureKind,
}: {
  outcome: ProjectMutationOutcome
  failureKind?: ProjectFailureKind
}): void {
  send({
    name: 'projects:project_updated',
    properties: {
      outcome,
      ...(failureKind && { failure_kind: failureKind }),
    },
  })
}

export function trackCreateBlockedShown(
  reason: ProjectCreateBlockedReason,
): void {
  send({
    name: 'projects:create_blocked_shown',
    properties: {
      reason,
    },
  })
}

export function trackUpgradeClicked(
  surface: ProjectUpgradeSurface,
  outcome: ProjectUpgradeOutcome,
): void {
  send({
    name: 'projects:upgrade_clicked',
    properties: {
      surface,
      outcome,
    },
  })
}

export function trackManageProjectClicked(): void {
  send({
    name: 'projects:manage_project_clicked',
  })
}

export function trackWorkflowCopied({
  outcome,
  destinationIsDefault,
}: {
  outcome: ProjectMutationOutcome
  destinationIsDefault: boolean
}): void {
  send({
    name: 'projects:workflow_copied',
    properties: {
      outcome,
      destination_is_default: destinationIsDefault,
    },
  })
}

export function trackCopyOpened(outcome: ProjectCopyOpenOutcome): void {
  send({
    name: 'projects:copy_opened',
    properties: {
      outcome,
    },
  })
}

export function trackWorkflowDeleted(restorable: boolean): void {
  send({
    name: 'projects:workflow_deleted',
    properties: {
      restorable,
    },
  })
}

export function trackOwnerNoticeViewed(): void {
  useTelemetry()?.trackProjectsEvent({
    name: 'projects:owner_notice_viewed',
  })
}

export function trackProjectActionRefused(
  code: ProjectActionRefusedCode,
  surface: ProjectActionRefusedSurface,
): void {
  send({
    name: 'projects:action_refused',
    properties: {
      code,
      surface,
    },
  })
}

export function trackProjectActionRefusedFromError(
  error: unknown,
  surface: ProjectActionRefusedSurface,
): void {
  if (!(error instanceof WorkspaceApiError)) return
  if (!isProjectActionRefusedCode(error.code)) return
  trackProjectActionRefused(error.code, surface)
}

export function trackRunTargetRepicked({
  source,
  optionCount,
  outcome,
}: {
  source: ProjectRunTargetRepickSource
  optionCount: number
  outcome: ProjectRunTargetRepickOutcome
}): void {
  send({
    name: 'projects:run_target_repicked',
    properties: {
      source,
      option_count_bucket: countBucket(optionCount),
      outcome,
    },
  })
}

export function trackRunTargetFallbackApplied(): void {
  send({
    name: 'projects:run_target_fallback_applied',
  })
}

export function trackRunTargetUnavailable(
  reason: ProjectRunTargetUnavailableReason,
): void {
  send({
    name: 'projects:run_target_unavailable_shown',
    properties: {
      reason,
    },
  })
}
