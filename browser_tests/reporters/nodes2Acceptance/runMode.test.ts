import {
  buildLabel,
  runModeFrom,
} from '@e2e/reporters/nodes2Acceptance/runMode'
import { describe, expect, it } from 'vitest'

describe('runModeFrom', () => {
  it.for([
    [{}, 'plain'],
    [{ NODES2_ACCEPTANCE_COMPAT_PACK: '/compat' }, 'Run A'],
    [{ NODES2_ACCEPTANCE_UPSTREAM_PATCHES: '/compat' }, 'Run B'],
    [{ NODES2_ACCEPTANCE_COMPAT_PACK: '' }, 'plain'],
  ] as const)('reads %j as %s', ([env, mode]) => {
    expect(runModeFrom(env)).toBe(mode)
  })
})

describe('buildLabel', () => {
  it('names the run mode after the build, and only the build for data recorded before modes', () => {
    expect(buildLabel({ commit: 'abc', mode: 'Run B' })).toBe(
      'abc (Run B: upstream patches applied)',
    )
    expect(buildLabel({ commit: 'abc' })).toBe('abc')
  })
})
