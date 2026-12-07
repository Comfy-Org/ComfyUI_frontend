import { describe, expect, it } from 'vitest'

import type { PackStatusType } from '@/platform/customNodes/manager/utils/packStatusPresentation'
import {
  isVerifiedVersion,
  resolvePackStatusPresentation
} from '@/platform/customNodes/manager/utils/packStatusPresentation'

describe('resolvePackStatusPresentation', () => {
  it.for([
    ['NodeVersionStatusActive', 'active', 'success'],
    ['NodeVersionStatusPending', 'pending', 'warning'],
    ['NodeVersionStatusFlagged', 'flagged', 'warning'],
    ['NodeVersionStatusBanned', 'banned', 'error'],
    ['NodeVersionStatusDeleted', 'deleted', 'warning'],
    ['NodeStatusActive', 'active', 'success'],
    ['NodeStatusBanned', 'banned', 'error'],
    ['NodeStatusDeleted', 'deleted', 'warning']
  ] as const)('presents %s as %s/%s', ([statusType, label, severity]) => {
    expect(resolvePackStatusPresentation({ statusType })).toEqual({
      label,
      severity
    })
  })

  it('presents flagged at a lower severity than banned', () => {
    const flagged = resolvePackStatusPresentation({
      statusType: 'NodeVersionStatusFlagged'
    })
    const banned = resolvePackStatusPresentation({
      statusType: 'NodeVersionStatusBanned'
    })

    expect(flagged.severity).toBe('warning')
    expect(banned.severity).toBe('error')
  })

  it.for(['NodeVersionStatusBanned', 'NodeStatusBanned'] as const)(
    'keeps the %s presentation when compatibility issues are also present',
    (statusType) => {
      expect(
        resolvePackStatusPresentation({
          statusType,
          hasCompatibilityIssues: true
        })
      ).toEqual({ label: 'banned', severity: 'error' })
    }
  )

  it.for(['NodeVersionStatusActive', 'NodeVersionStatusFlagged'] as const)(
    'presents %s with compatibility issues as conflicting',
    (statusType) => {
      expect(
        resolvePackStatusPresentation({
          statusType,
          hasCompatibilityIssues: true
        })
      ).toEqual({ label: 'conflicting', severity: 'error' })
    }
  )

  it('lets an import failure outrank every status', () => {
    expect(
      resolvePackStatusPresentation({
        statusType: 'NodeVersionStatusBanned',
        hasCompatibilityIssues: true,
        importFailed: true
      })
    ).toEqual({ label: 'importFailed', severity: 'error' })
  })

  it('falls back to unknown for an unrecognised status', () => {
    expect(
      resolvePackStatusPresentation({
        statusType: 'NotARealStatus' as PackStatusType
      })
    ).toEqual({ label: 'unknown', severity: 'secondary' })
  })
})

describe('isVerifiedVersion', () => {
  it.for([
    ['NodeVersionStatusActive', false, true],
    ['NodeVersionStatusActive', true, false],
    ['NodeVersionStatusFlagged', false, false],
    ['NodeVersionStatusPending', false, false],
    ['NodeVersionStatusBanned', false, false],
    ['NodeVersionStatusDeleted', false, false],
    ['NodeStatusActive', false, false],
    [undefined, false, false]
  ] as const)(
    'treats %s with hasConflict %s as verified: %s',
    ([status, hasConflict, verified]) => {
      expect(isVerifiedVersion({ status, hasConflict })).toBe(verified)
    }
  )
})
