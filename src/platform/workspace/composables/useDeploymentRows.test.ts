import { describe, expect, it } from 'vitest'

import type { WorkspaceDeployment } from '@/platform/workspace/api/workspaceApi'
import type { DeploymentCompatibilityMark } from '@/platform/workspace/composables/useDeploymentCompatibility'
import type { FollowedBuild } from '@/platform/workspace/platformFrame/platformFrameBuild'

import { followedUpdateOf, sectionRows } from './useDeploymentRows'

const runs: DeploymentCompatibilityMark = { kind: 'runs' }
const missing: DeploymentCompatibilityMark = {
  kind: 'missing',
  nodeTypes: ['Image Saver'],
}
const unknown: DeploymentCompatibilityMark = { kind: 'unknown' }

describe('sectionRows', () => {
  it.for([
    {
      when: 'no row is checked',
      marks: { cloud: null, a: null, b: null },
      picked: 'b',
      sections: [['runOn', ['b', 'cloud', 'a']]],
    },
    {
      when: 'the check leaves out a row',
      marks: { cloud: runs, a: missing, b: null },
      picked: 'cloud',
      sections: [['runOn', ['cloud', 'a', 'b']]],
    },
    {
      when: 'every row runs the workflow',
      marks: { cloud: runs, a: runs, b: runs },
      picked: 'a',
      sections: [['runOn', ['a', 'cloud', 'b']]],
    },
    {
      when: 'no row runs the workflow',
      marks: { cloud: missing, a: unknown, b: missing },
      picked: 'cloud',
      sections: [['runOn', ['cloud', 'a', 'b']]],
    },
    {
      when: 'the marks disagree',
      marks: { cloud: missing, a: runs, b: unknown },
      picked: 'cloud',
      sections: [
        ['current', ['cloud']],
        ['compatible', ['a']],
        ['incompatible', ['b']],
      ],
    },
    {
      when: 'the picked row is the only one that runs the workflow',
      marks: { cloud: missing, a: runs, b: missing },
      picked: 'a',
      sections: [
        ['current', ['a']],
        ['incompatible', ['cloud', 'b']],
      ],
    },
    {
      when: 'the picked row is not listed',
      marks: { cloud: missing, a: runs },
      picked: 'gone',
      sections: [
        ['compatible', ['a']],
        ['incompatible', ['cloud']],
      ],
    },
  ] satisfies {
    when: string
    marks: Record<string, DeploymentCompatibilityMark | null>
    picked: string
    sections: [string, string[]][]
  }[])('sections the rows when $when', ({ marks, picked, sections }) => {
    const rows = Object.entries(marks).map(([value, mark]) => ({
      value,
      mark,
    }))

    expect(
      sectionRows(rows, picked).map((section) => [
        section.key,
        section.rows.map((row) => row.value),
      ]),
    ).toEqual(sections)
  })
})

describe('followedUpdateOf', () => {
  const deployment: WorkspaceDeployment = {
    deployment_id: 'dep-1',
    release_id: 'rel-1',
    release_version: 1,
    build_id: 'build-1',
    can_start: false,
    created_at: '2026-12-07T00:00:00Z',
    status: 'ready',
  }
  const update: FollowedBuild = {
    accountId: 'acct',
    workspaceId: 'ws',
    kind: 'update',
    buildId: 'build-1',
    deploymentId: 'dep-1',
    deploymentName: 'face-replacement',
    releaseId: 'rel-2',
    version: 2,
    previousReleaseId: 'rel-1',
    previousVersion: 1,
    stage: 'building',
    progress: null,
    startedAt: 0,
  }

  it.for([
    { when: 'it builds', build: update },
    { when: 'it deploys', build: { ...update, stage: 'deploying' as const } },
    {
      when: 'it builds from an unknown release',
      build: { ...update, previousReleaseId: null, previousVersion: null },
    },
    {
      when: 'it moves to another Build whose versions run lower',
      build: { ...update, buildId: 'build-2', version: 1 },
      listed: { ...deployment, release_id: 'rel-b-5', release_version: 5 },
    },
    {
      when: 'the listing still shows an older release than the one it started from',
      build: { ...update, previousReleaseId: 'rel-0', previousVersion: 0 },
    },
  ] satisfies {
    when: string
    build: FollowedBuild
    listed?: WorkspaceDeployment
  }[])(
    'follows an update to a ready deployment while $when',
    ({ build, listed }) => {
      expect(followedUpdateOf(build, listed ?? deployment)).toBe(build)
    },
  )

  it.for([
    { when: 'nothing is followed', build: null, listed: deployment },
    {
      when: 'the build is new',
      build: { ...update, kind: 'new' as const },
      listed: deployment,
    },
    {
      when: 'the update finished',
      build: { ...update, stage: 'finishing' as const },
      listed: deployment,
    },
    {
      when: 'the update is for another deployment',
      build: { ...update, deploymentId: 'dep-2' },
      listed: deployment,
    },
    {
      when: 'the deployment is not ready',
      build: update,
      listed: { ...deployment, status: 'starting' as const },
    },
    {
      when: 'the deployment already runs the new release',
      build: update,
      listed: { ...deployment, release_id: 'rel-2', release_version: 2 },
    },
    {
      when: 'the listing has no version but runs the new release',
      build: update,
      listed: {
        ...deployment,
        release_id: 'rel-2',
        release_version: undefined,
      },
    },
    {
      when: 'a newer update replaced it',
      build: update,
      listed: { ...deployment, release_id: 'rel-4', release_version: 4 },
    },
    {
      when: 'a newer update replaced one that started from an unknown release',
      build: { ...update, previousReleaseId: null, previousVersion: null },
      listed: { ...deployment, release_id: 'rel-4', release_version: 4 },
    },
  ])('follows no update when $when', ({ build, listed }) => {
    expect(followedUpdateOf(build, listed)).toBeNull()
  })
})
