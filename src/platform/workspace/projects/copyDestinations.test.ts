import { describe, expect, it } from 'vitest'

import {
  listProjectsAtLimit,
  listProjectsByRole
} from '@/platform/workspace/api/__fixtures__/projects'
import { copyDestinations } from '@/platform/workspace/projects/copyDestinations'

function ids(projects: { id: string }[]) {
  return projects.map(({ id }) => id)
}

describe('copyDestinations', () => {
  it('keeps projects the caller can add workflows to, never the default', () => {
    expect(ids(copyDestinations(listProjectsByRole.builder.projects))).toEqual([
      'proj-studio'
    ])
  })

  it('drops projects the caller can only read', () => {
    expect(copyDestinations(listProjectsByRole.runner.projects)).toEqual([])
  })

  it('drops frozen projects', () => {
    expect(ids(copyDestinations(listProjectsAtLimit.projects))).toEqual([
      'proj-studio'
    ])
  })
})
