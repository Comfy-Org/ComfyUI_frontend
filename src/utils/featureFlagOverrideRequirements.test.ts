import { describe, expect, it } from 'vitest'

import { resolveOverrideWithRequirements } from '@/utils/featureFlagOverrideRequirements'

function resolved(overrides: Record<string, unknown>) {
  const read = (flagKey: string) => overrides[flagKey]
  return {
    management: resolveOverrideWithRequirements('asset_management', read),
    folders: resolveOverrideWithRequirements('asset_folders', read),
    search: resolveOverrideWithRequirements('asset_search', read),
  }
}

describe('resolveOverrideWithRequirements', () => {
  it.for([
    {
      name: 'no overrides',
      overrides: {},
      expected: {
        management: undefined,
        folders: undefined,
        search: undefined,
      },
    },
    {
      name: 'only the root flag on',
      overrides: { asset_management: true },
      expected: { management: true, folders: undefined, search: undefined },
    },
    {
      name: 'folders on turns the root flag on',
      overrides: { asset_folders: true },
      expected: { management: true, folders: true, search: undefined },
    },
    {
      name: 'the root flag off turns folders and search off',
      overrides: { asset_management: false },
      expected: { management: false, folders: false, search: false },
    },
    {
      name: 'the root flag off wins over folders on',
      overrides: { asset_management: false, asset_folders: true },
      expected: { management: false, folders: false, search: false },
    },
    {
      name: 'folders off leaves the root flag alone',
      overrides: { asset_folders: false },
      expected: { management: undefined, folders: false, search: undefined },
    },
  ])('$name', ({ overrides, expected }) => {
    expect(resolved(overrides)).toEqual(expected)
  })

  it('returns the override of a flag with no requirement as it is', () => {
    expect(resolveOverrideWithRequirements('other_flag', () => 'enforce')).toBe(
      'enforce',
    )
  })
})
