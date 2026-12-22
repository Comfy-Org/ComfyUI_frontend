import type { JobListItem } from '@/platform/queue/presentation/queueDisplay'

type Translate = (key: string) => string

const joinDetails = (details: (string | undefined | false)[]) =>
  [...new Set(details.filter(Boolean))].join(' · ')

function runningDetails(job: JobListItem, t: Translate) {
  if (job.isDownloadingModel || job.progressTotalPercent === undefined)
    return [job.title, job.meta]
  const node = job.runningNodeName
  return [
    `${job.progressTotalPercent}%`,
    node &&
      node !== t('g.emDash') &&
      `${node} ${job.progressCurrentPercent ?? 0}%`,
  ]
}

/** The line under the name of a run that has no result to show yet. */
export function jobRowSubtitle(
  job: JobListItem,
  t: Translate,
  { showsOnCanvas = false }: { showsOnCanvas?: boolean } = {},
): string {
  if (job.state === 'running')
    return joinDetails([
      ...runningDetails(job, t),
      showsOnCanvas && t('queueStatus.onCanvas'),
    ])
  if (job.state === 'pending' && job.queuedSubtitle && !job.isDownloadingModel)
    return job.queuedSubtitle
  return joinDetails([job.title, job.meta])
}
