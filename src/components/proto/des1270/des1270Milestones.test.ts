import { describe, expect, it } from 'vitest'

import { MILESTONES, currentMilestone } from './des1270Milestones'

describe('tune milestones', () => {
  it('finds the milestone whose preset matches every option', () => {
    for (const milestone of MILESTONES)
      expect(currentMilestone({ ...milestone.preset })?.id).toBe(milestone.id)
  })

  it('is custom once any option differs from every preset', () => {
    const [, m1] = MILESTONES
    expect(currentMilestone({ ...m1.preset, jumpZoom: 'fit' })).toBeUndefined()
  })

  it('keeps M2 to the PRD differences from M1', () => {
    const [, m1, m2] = MILESTONES
    const changed = (
      Object.keys(m1.preset) as (keyof typeof m1.preset)[]
    ).filter((key) => m1.preset[key] !== m2.preset[key])
    expect(changed).toEqual(
      expect.arrayContaining([
        'composerOpens',
        'chatHistory',
        'pinsControl',
        'topbarAgent',
        'composerNodePick'
      ])
    )
    expect(changed).toHaveLength(5)
  })
})
