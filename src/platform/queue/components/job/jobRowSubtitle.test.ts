import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'
import type { JobListItem } from '@/platform/queue/presentation/queueDisplay'

import { jobRowSubtitle } from './jobRowSubtitle'

const { t } = i18n.global

const job = (overrides: Partial<JobListItem>): JobListItem => ({
  id: 'a',
  title: 'Total: 70%',
  meta: 'KSampler : 52%',
  state: 'running',
  ...overrides,
})
const running = {
  progressTotalPercent: 70,
  progressCurrentPercent: 52,
  runningNodeName: 'KSampler',
}

describe('jobRowSubtitle', () => {
  it.for<[string, Partial<JobListItem>, boolean, string]>([
    ['the node that is running', running, false, '70% · KSampler 52%'],
    ['the run on the canvas', running, true, '70% · KSampler 52% · On canvas'],
    [
      'no node before one starts',
      { ...running, runningNodeName: t('g.emDash') },
      false,
      '70%',
    ],
    [
      'the state of a run with no progress yet',
      { title: 'Running', meta: '' },
      false,
      'Running',
    ],
    [
      'the model it downloads',
      {
        ...running,
        isDownloadingModel: true,
        title: 'Downloading flux',
        meta: '1 GB of 2 GB',
      },
      false,
      'Downloading flux · 1 GB of 2 GB',
    ],
    [
      'why it waits',
      {
        state: 'pending',
        title: 'Waiting: plan limit is full',
        meta: '14:20:18',
        queuedSubtitle: 'Waiting: plan limit is full · #1',
      },
      false,
      'Waiting: plan limit is full · #1',
    ],
    [
      'when it was cancelled',
      { state: 'cancelled', title: 'Cancelled', meta: '14:20:18' },
      false,
      'Cancelled · 14:20:18',
    ],
    [
      'a failure only once',
      { state: 'failed', title: 'Failed', meta: 'Failed' },
      false,
      'Failed',
    ],
  ])('shows %s', ([, overrides, onCanvas, expected]) => {
    expect(jobRowSubtitle(job(overrides), t, { showsOnCanvas: onCanvas })).toBe(
      expected,
    )
  })
})
