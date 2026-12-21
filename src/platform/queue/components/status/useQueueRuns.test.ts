import { render } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent, nextTick, ref } from 'vue'

import { i18n } from '@/i18n'
import type { WaitReason } from '@/platform/queue/components/capacity/runCapacity'
import type {
  JobListItem,
  JobState,
} from '@/platform/queue/presentation/queueDisplay'
import { useExecutionStore } from '@/stores/executionStore'

import { useQueueRuns } from './useQueueRuns'

const reasons = new Map<string, WaitReason>()
vi.mock(import('@/platform/queue/components/capacity/useRunCapacity'), () => ({
  useWaitReasons: () => computed(() => reasons),
}))

const job = (id: string, state: JobState): JobListItem => ({
  id,
  title: '',
  meta: '',
  state,
  progressTotalPercent: state === 'running' ? 41.6 : undefined,
})

function setup(initial: JobListItem[]) {
  const jobs = ref(initial)
  let runs!: ReturnType<typeof useQueueRuns>
  render(
    defineComponent({
      setup() {
        runs = useQueueRuns(() => jobs.value)
        return () => null
      },
    }),
    { global: { plugins: [i18n] } },
  )
  return { jobs, ...runs }
}

describe('useQueueRuns', () => {
  beforeEach(() => {
    useExecutionStore().jobIdToSessionWorkflowPath = new Map([
      ['a', 'workflows/Portrait.json'],
    ])
    sessionStorage.clear()
    reasons.clear()
  })

  it('names rows by workflow and lists running runs before queued ones', () => {
    const { rows } = setup([
      job('c', 'pending'),
      job('b', 'pending'),
      job('a', 'running'),
    ])
    expect(rows.value.map(({ id }) => id)).toEqual(['a', 'b', 'c'])
    expect(rows.value[0]).toMatchObject({ title: 'Portrait', progress: 42 })
    expect(rows.value[1].subtitle).toBe('Next up')
    expect(rows.value[2].subtitle).toBe('Number 2 in the queue')
  })

  it('says why a queued run waits', () => {
    reasons.set('b', 'plan')
    const { rows } = setup([job('b', 'pending')])
    expect(rows.value[0]).toMatchObject({
      held: true,
      subtitle: 'Waiting: plan limit is full',
    })
  })

  it('keeps a failed run in the list while others run', async () => {
    const { rows, jobs } = setup([job('b', 'running'), job('a', 'running')])
    jobs.value = [job('old', 'failed'), job('b', 'running'), job('a', 'failed')]
    await nextTick()
    expect(rows.value.map(({ id, status }) => [id, status])).toEqual([
      ['b', 'running'],
      ['a', 'failed'],
    ])
  })

  it.for([
    ['completed', 'completed'],
    ['failed', 'failed'],
    ['cancelled', 'cancelled'],
  ] as const)('ends a batch with a %s run as %s', async ([state, expected]) => {
    const { outcome, jobs } = setup([job('a', 'running')])
    jobs.value = [job('a', state)]
    await nextTick()
    expect(outcome.value).toBe(expected)
  })

  it('ends as cancelled when the last runs were stopped, whatever failed before', async () => {
    const { outcome, jobs, markStopped } = setup([job('a', 'running')])
    markStopped(['a'])
    jobs.value = [job('a', 'failed')]
    await nextTick()
    expect(outcome.value).toBe('cancelled')
  })
})
