import { describe, expect, it } from 'vitest'

import { toRunCapacity } from './useRunCapacity'

const limit = { limit: 25, waiting: 1, offer: { kind: 'none' } } as const

describe('toRunCapacity', () => {
  it('counts own runs against a personal plan', () => {
    expect(toRunCapacity({ ...limit, scope: 'plan' }, 3)?.running).toBe(3)
  })

  it.for([
    { workspaceRunning: 25, own: 3, expected: 25 },
    { workspaceRunning: 2, own: 3, expected: 3 },
  ])(
    'counts $expected with $workspaceRunning in the workspace and $own own',
    ({ workspaceRunning, own, expected }) => {
      expect(
        toRunCapacity({ ...limit, scope: 'workspace', workspaceRunning }, own)
          ?.running,
      ).toBe(expected)
    },
  )

  it('reports no shared limit until the workspace total is known', () => {
    expect(toRunCapacity({ ...limit, scope: 'workspace' }, 3)).toBeNull()
  })
})
