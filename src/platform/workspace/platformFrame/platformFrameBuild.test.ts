import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  KEPT_BUILD_KEY,
  KEPT_BUILD_MAX_AGE_MS,
  advanceBuild,
  buildRowProgress,
  forgetBuild,
  isInFlight,
  keepBuild,
  readKeptBuild,
  startFollowing
} from './platformFrameBuild'
import type { FollowedBuild } from './platformFrameBuild'

const started = {
  type: 'build-started',
  kind: 'update',
  buildId: 'b-1',
  releaseId: 'r-2',
  version: 2,
  deploymentId: 'dep-1',
  deploymentName: 'portrait-upscale'
} as const

const NOW = new Date('2026-11-22T10:00:00Z').getTime()

function following(): FollowedBuild {
  return startFollowing(
    started,
    { release_id: 'r-1', release_version: 1 },
    { accountId: 'uid-ana', workspaceId: 'ws-1' }
  )
}

beforeEach(() => {
  vi.useFakeTimers({ now: NOW })
  sessionStorage.clear()
})

describe('startFollowing', () => {
  it('remembers the release the deployment ran before the update', () => {
    expect(following()).toEqual({
      kind: 'update',
      buildId: 'b-1',
      accountId: 'uid-ana',
      workspaceId: 'ws-1',
      deploymentId: 'dep-1',
      deploymentName: 'portrait-upscale',
      releaseId: 'r-2',
      version: 2,
      previousReleaseId: 'r-1',
      previousVersion: 1,
      stage: 'building',
      progress: null,
      startedAt: NOW
    })
  })

  it('has no earlier release for a new deployment', () => {
    const build = startFollowing({ ...started, kind: 'new' }, undefined, {
      accountId: 'uid-ana',
      workspaceId: null
    })

    expect(build).toMatchObject({
      previousReleaseId: null,
      previousVersion: null
    })
  })
})

describe('advanceBuild', () => {
  it.for([
    {
      message: {
        type: 'build-progress',
        releaseId: 'r-2',
        step: 2,
        of: 5,
        label: 'Installing nodes'
      },
      changes: { stage: 'building', progress: { step: 2, of: 5 } }
    },
    {
      message: { type: 'deploy-sent', releaseId: 'r-2', deploymentId: 'dep-1' },
      changes: { stage: 'deploying' }
    },
    {
      message: { type: 'build-failed', releaseId: 'r-2', reason: 'pip' },
      changes: { stage: 'failed' }
    },
    {
      message: {
        type: 'deploy-failed',
        releaseId: 'r-2',
        deploymentId: 'dep-1',
        reason: 'no GPU'
      },
      changes: { stage: 'failed' }
    }
  ] as const)('moves on $message.type', ({ message, changes }) => {
    expect(advanceBuild(following(), message)).toMatchObject(changes)
  })

  it('ignores a message about another release', () => {
    const build = following()

    expect(
      advanceBuild(build, {
        type: 'deploy-sent',
        releaseId: 'r-9',
        deploymentId: 'dep-1'
      })
    ).toBe(build)
  })

  it('stops counting a failed build as in flight', () => {
    const failed = advanceBuild(following(), {
      type: 'build-failed',
      releaseId: 'r-2',
      reason: 'pip'
    })

    expect(isInFlight(following())).toBe(true)
    expect(isInFlight(failed)).toBe(false)
    expect(isInFlight(null)).toBe(false)
  })
})

describe('keeping a build across a reload', () => {
  it('reads back the build it kept, without its progress', () => {
    const build = advanceBuild(following(), {
      type: 'build-progress',
      releaseId: 'r-2',
      step: 2,
      of: 5,
      label: 'Installing nodes'
    })
    keepBuild(build)

    expect(readKeptBuild()).toEqual({ ...build, progress: null })
  })

  it('reads back the model names it kept, so a reload lists them again', () => {
    const build = startFollowing(
      { ...started, models: ['a.safetensors'] },
      undefined,
      { accountId: 'uid-ana', workspaceId: 'ws-1' }
    )
    keepBuild(build)

    expect(readKeptBuild()?.models).toEqual(['a.safetensors'])
  })

  it('reads back the Build name it kept', () => {
    const build = startFollowing(
      { ...started, buildName: 'Flux Studio' },
      undefined,
      { accountId: 'uid-ana', workspaceId: 'ws-1' }
    )
    keepBuild(build)

    expect(readKeptBuild()?.buildName).toBe('Flux Studio')
  })

  it('reads nothing once the build is forgotten', () => {
    keepBuild(following())
    forgetBuild()

    expect(readKeptBuild()).toBeNull()
  })

  it('preserves the kept build when storage cannot be read', () => {
    const build = following()
    keepBuild(build)
    const read = vi.spyOn(sessionStorage, 'getItem').mockImplementation(() => {
      throw new DOMException('Storage denied', 'SecurityError')
    })

    expect(readKeptBuild()).toBeNull()
    read.mockRestore()
    expect(readKeptBuild()).toEqual(build)
  })

  it('drops a build kept too long ago', () => {
    keepBuild(following())
    vi.setSystemTime(NOW + KEPT_BUILD_MAX_AGE_MS + 1)

    expect(readKeptBuild()).toBeNull()
    expect(sessionStorage.getItem(KEPT_BUILD_KEY)).toBeNull()
  })

  it.for([
    { label: 'text that is not JSON', raw: '{' },
    { label: 'a failed build', raw: { stage: 'failed' } },
    { label: 'a build with no release', raw: { releaseId: 7 } },
    { label: 'a build kept with no account', raw: { accountId: undefined } }
  ])('drops $label', ({ raw }) => {
    sessionStorage.setItem(
      KEPT_BUILD_KEY,
      typeof raw === 'string'
        ? raw
        : JSON.stringify({
            ...startFollowing(started, undefined, {
              accountId: 'uid-ana',
              workspaceId: null
            }),
            ...raw
          })
    )

    expect(readKeptBuild()).toBeNull()
  })
})

describe('buildRowProgress', () => {
  const MINUTE = 60_000

  function at(
    stage: FollowedBuild['stage'],
    progress: FollowedBuild['progress']
  ): FollowedBuild {
    return { ...following(), stage, progress, startedAt: NOW - 4 * MINUTE }
  }

  it.for([
    {
      when: 'two of five steps took four minutes',
      build: at('building', { step: 3, of: 5, at: NOW }),
      now: NOW,
      expected: { percent: 40, minutesLeft: 6, deploying: false }
    },
    {
      when: 'two minutes pass inside the third step',
      build: at('building', { step: 3, of: 5, at: NOW }),
      now: NOW + 2 * MINUTE,
      expected: { percent: 40, minutesLeft: 4, deploying: false }
    },
    {
      when: 'the last step is running',
      build: at('building', { step: 5, of: 5, at: NOW }),
      now: NOW,
      expected: { percent: 80, minutesLeft: 1, deploying: false }
    },
    {
      when: 'the first step is running',
      build: at('building', { step: 1, of: 5, at: NOW }),
      now: NOW,
      expected: { percent: 0, minutesLeft: null, deploying: false }
    },
    {
      when: 'no step has reported yet',
      build: at('building', null),
      now: NOW,
      expected: { percent: 0, minutesLeft: null, deploying: false }
    },
    {
      when: 'the step count is zero',
      build: at('building', { step: 3, of: 0, at: NOW }),
      now: NOW,
      expected: { percent: 0, minutesLeft: null, deploying: false }
    },
    {
      when: 'the step is negative',
      build: at('building', { step: -2, of: 5, at: NOW }),
      now: NOW,
      expected: { percent: 0, minutesLeft: null, deploying: false }
    },
    {
      when: 'the step runs past the total, still building',
      build: at('building', { step: 7, of: 5, at: NOW }),
      now: NOW,
      expected: { percent: 100, minutesLeft: null, deploying: false }
    },
    {
      when: 'the step has no report time',
      build: at('building', { step: 3, of: 5 }),
      now: NOW,
      expected: { percent: 40, minutesLeft: null, deploying: false }
    },
    {
      when: 'the steps take longer than the estimate',
      build: at('building', { step: 3, of: 5, at: NOW }),
      now: NOW + 20 * MINUTE,
      expected: { percent: 40, minutesLeft: null, deploying: false }
    },
    {
      when: 'it deploys, with no time from Platform',
      build: at('deploying', null),
      now: NOW,
      expected: { percent: 100, minutesLeft: null, deploying: true }
    }
  ])(
    'reads $expected.percent% and $expected.minutesLeft min when $when',
    ({ build, now, expected }) => {
      expect(buildRowProgress(build, now)).toEqual(expected)
    }
  )

  it('stamps when each step reports', () => {
    const build = advanceBuild(following(), {
      type: 'build-progress',
      releaseId: 'r-2',
      step: 2,
      of: 5,
      label: 'Installing nodes'
    })
    expect(build.progress).toEqual({ step: 2, of: 5, at: NOW })
  })

  it('keeps the first stamp when the same step reports again', () => {
    const progress = {
      type: 'build-progress',
      releaseId: 'r-2',
      step: 2,
      of: 5,
      label: 'Installing nodes'
    } as const
    const first = advanceBuild(following(), progress)
    vi.setSystemTime(NOW + MINUTE)

    expect(advanceBuild(first, progress).progress?.at).toBe(NOW)
    expect(advanceBuild(first, { ...progress, step: 3 }).progress?.at).toBe(
      NOW + MINUTE
    )
  })
})
