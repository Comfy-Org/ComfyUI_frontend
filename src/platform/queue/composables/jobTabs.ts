const jobTabs = ['All', 'Completed', 'OnHold', 'Failed'] as const
export type JobTab = (typeof jobTabs)[number]

export const jobTabLabelKeys: Record<JobTab, string> = {
  All: 'g.all',
  Completed: 'g.completed',
  OnHold: 'queue.onHold',
  Failed: 'g.failed',
}

export function getVisibleJobTabs({
  hasFailedJobs,
  hasHeldJobs = false,
}: {
  hasFailedJobs: boolean
  hasHeldJobs?: boolean
}): readonly JobTab[] {
  return jobTabs.filter(
    (tab) =>
      (hasFailedJobs || tab !== 'Failed') && (hasHeldJobs || tab !== 'OnHold'),
  )
}
