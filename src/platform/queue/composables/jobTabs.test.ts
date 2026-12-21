import { describe, expect, it } from 'vitest'

import { getVisibleJobTabs } from '@/platform/queue/composables/jobTabs'

describe('getVisibleJobTabs', () => {
  it.for([
    {
      hasFailedJobs: true,
      hasHeldJobs: false,
      expected: ['All', 'Completed', 'Failed'],
    },
    {
      hasFailedJobs: false,
      hasHeldJobs: false,
      expected: ['All', 'Completed'],
    },
    {
      hasFailedJobs: false,
      hasHeldJobs: true,
      expected: ['All', 'Completed', 'OnHold'],
    },
    {
      hasFailedJobs: true,
      hasHeldJobs: true,
      expected: ['All', 'Completed', 'OnHold', 'Failed'],
    },
  ])(
    'shows $expected when hasFailedJobs is $hasFailedJobs and hasHeldJobs is $hasHeldJobs',
    ({ hasFailedJobs, hasHeldJobs, expected }) => {
      expect(getVisibleJobTabs({ hasFailedJobs, hasHeldJobs })).toEqual(
        expected,
      )
    },
  )
})
