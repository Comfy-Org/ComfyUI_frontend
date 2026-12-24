import { describe, expect, it } from 'vitest'

import { readOpenCloudLaunch } from '@/platform/workspace/openCloudLaunch'

describe('readOpenCloudLaunch', () => {
  it.for([
    { name: 'a bare double-slash path', path: '//' },
    { name: 'a triple-slash path', path: '///' },
    {
      name: 'a question mark in the first key',
      path: '/??workspace_open=1&workspace=ws-1',
    },
    { name: 'a plain app path', path: '/workflows?id=7#top' },
  ])('returns null for $name', ({ path }) => {
    expect(readOpenCloudLaunch(path)).toBeNull()
  })

  it.for([
    { name: 'a normal path', path: '/?workspace_open=1&workspace=ws-1' },
    { name: 'a double-slash path', path: '//?workspace_open=1&workspace=ws-1' },
    {
      name: 'a full URL',
      path: 'https://cloud.comfy.org/?workspace_open=1&workspace=ws-1#top',
    },
  ])('reads the launch target from $name', ({ path }) => {
    expect(readOpenCloudLaunch(path)).toEqual({
      switching: false,
      targetId: 'ws-1',
    })
  })

  it('reads a launch without a target from a double-slash path', () => {
    expect(readOpenCloudLaunch('//?workspace_open=1')).toEqual({
      switching: false,
      targetId: null,
    })
  })

  it('reads the switch target and ignores a query-like hash', () => {
    expect(
      readOpenCloudLaunch(
        '//?workspace_open=switching&workspace_open_target=ws-2#?workspace_open=1',
      ),
    ).toEqual({ switching: true, targetId: 'ws-2' })
  })

  it('ignores parameters that only appear in the hash', () => {
    expect(readOpenCloudLaunch('/#?workspace_open=1')).toBeNull()
  })
})
