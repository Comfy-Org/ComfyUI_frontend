import { reportError } from '@comfyorg/telemetry/reportError'
import { describe, expect, it, vi } from 'vitest'

import { versionMembers } from './versionMembers'

function membersAt(features: readonly string[] = []) {
  return versionMembers(
    Object.freeze([1, 2, 3] as const),
    new Map(features.map((name) => [name, [1, 2, 3] as const]))
  )
}

describe('the version members of a served version', () => {
  it.for([
    { text: 'v1.2.3', atLeast: true },
    { text: 'v1.1.9', atLeast: true },
    { text: 'v1.2.4', atLeast: false },
    { text: 'v1.10.0', atLeast: false },
    { text: '1.2.3', atLeast: true },
    { text: 'v0.9.9', atLeast: true },
    { text: 'v2.0.0', atLeast: false }
  ])('compare $text as $atLeast, as Python does', ({ text, atLeast }) => {
    expect(membersAt().isApiVersionAtLeast(text)).toBe(atLeast)
    expect(reportError).not.toHaveBeenCalled()
  })

  it.for([
    'v4',
    '4.0',
    'v4.0.0.1',
    'V4.0.0',
    ' v4.0.0',
    'v4.0.0rc1',
    'v4.0.x',
    'v٤.0.0',
    ''
  ])('refuse %j, as Python does, with undefined and one report', (text) => {
    expect(membersAt().isApiVersionAtLeast(text)).toBeUndefined()
    expect(reportError).toHaveBeenCalledOnce()
    expect(vi.mocked(reportError).mock.calls[0][1]).toMatchObject({
      errorType: 'failure_comparing_node_api_version'
    })
  })

  it.for([undefined, null, 4, {}, Symbol('v4')])(
    'refuse a version that is not text, %s, without throwing',
    (given) => {
      const members = membersAt()

      expect(
        Reflect.apply(members.isApiVersionAtLeast, members, [given])
      ).toBeUndefined()
      expect(reportError).toHaveBeenCalledOnce()
    }
  )

  it('report a spelling once, however often a pack asks, and each other spelling once', () => {
    const members = membersAt()

    members.isApiVersionAtLeast('v4')
    members.isApiVersionAtLeast('v4')
    members.isApiVersionAtLeast('4.0')

    expect(
      vi.mocked(reportError).mock.calls.map(([cause]) => String(cause))
    ).toEqual([
      "Error: isApiVersionAtLeast needs a version written as 'v4.0.0' or '4.0.0', not 'v4'.",
      "Error: isApiVersionAtLeast needs a version written as 'v4.0.0' or '4.0.0', not '4.0'."
    ])
  })

  it('give the version they were made with, the same frozen value each time', () => {
    const members = membersAt()

    expect(members.getApiVersion()).toEqual([1, 2, 3])
    expect(members.getApiVersion()).toBe(members.getApiVersion())
    expect(Object.isFrozen(members.getApiVersion())).toBe(true)
  })

  it('have a feature their version lists, and no other', () => {
    const members = membersAt(['batch_edits'])

    expect(members.hasFeature('batch_edits')).toBe(true)
    expect(members.hasFeature('other_feature')).toBe(false)
    expect(Reflect.apply(members.hasFeature, members, [undefined])).toBe(false)
  })

  it('have no feature when their version lists none', () => {
    expect(membersAt().hasFeature('batch_edits')).toBe(false)
  })
})
