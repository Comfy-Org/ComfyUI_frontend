import type { MessageVariants } from '@comfyorg/design-system/lib/message/message.variants'

import { deriveStatusFlags } from '@/platform/customNodes/manager/utils/conflictUtils'
import type { components } from '@/types/comfyRegistryTypes'

type PackVersionStatus = components['schemas']['NodeVersionStatus']
type PackStatus = components['schemas']['NodeStatus']

export type PackStatusType = PackVersionStatus | PackStatus
type PackStatusSeverity = MessageVariants['severity']

interface PackStatusPresentation {
  label: string
  severity: PackStatusSeverity
}

const STATUS_PRESENTATION: Partial<Record<string, PackStatusPresentation>> = {
  NodeStatusActive: { label: 'active', severity: 'success' },
  NodeStatusDeleted: { label: 'deleted', severity: 'warning' },
  NodeStatusBanned: { label: 'banned', severity: 'error' },
  NodeVersionStatusActive: { label: 'active', severity: 'success' },
  NodeVersionStatusPending: { label: 'pending', severity: 'warning' },
  NodeVersionStatusDeleted: { label: 'deleted', severity: 'warning' },
  NodeVersionStatusFlagged: { label: 'flagged', severity: 'warning' },
  NodeVersionStatusBanned: { label: 'banned', severity: 'error' },
} satisfies Record<PackStatusType, PackStatusPresentation>

const UNKNOWN_PRESENTATION: PackStatusPresentation = {
  label: 'unknown',
  severity: 'secondary',
}

export function resolvePackStatusPresentation({
  statusType,
  hasCompatibilityIssues = false,
  importFailed = false,
}: {
  statusType: string
  hasCompatibilityIssues?: boolean
  importFailed?: boolean
}): PackStatusPresentation {
  if (importFailed) return { label: 'importFailed', severity: 'error' }

  const presentation = Object.hasOwn(STATUS_PRESENTATION, statusType)
    ? (STATUS_PRESENTATION[statusType] ?? UNKNOWN_PRESENTATION)
    : UNKNOWN_PRESENTATION

  if (deriveStatusFlags(statusType).isBanned) return presentation

  if (hasCompatibilityIssues) return { label: 'conflicting', severity: 'error' }

  return presentation
}

export function isVerifiedVersion({
  packStatus,
  versionStatus,
  hasConflict,
}: {
  packStatus: PackStatus | undefined
  versionStatus: PackStatusType | undefined
  hasConflict: boolean
}): boolean {
  return (
    packStatus === 'NodeStatusActive' &&
    versionStatus === 'NodeVersionStatusActive' &&
    !hasConflict
  )
}
