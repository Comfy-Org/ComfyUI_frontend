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
      subtitle: 'Waiting: plan limit is full · #1',
    })
  })

  it('counts the place among the runs that the plan holds', () => {
    reasons.set('b', 'provider').set('c', 'plan').set('d', 'plan')
    const { rows } = setup([
      job('d', 'pending'),
      job('c', 'pending'),
      job('b', 'pending'),
    ])
    expect(rows.value.map(({ subtitle }) => subtitle)).toEqual([
      'Waiting for the provider',
      'Waiting: plan limit is full · #1',
      'Waiting: plan limit is full · #2',
    ])
  })

  it('gives no place in a workspace queue, where other members also wait', () => {
    reasons.set('b', 'workspace')
    const { rows } = setup([job('b', 'pending')])
    expect(rows.value[0].subtitle).toBe('Waiting: workspace limit is full')
  })

  it('marks the run on the canvas only while another one can replace it', async () => {
    const shown = { ...job('a', 'running'), isOnCanvas: true }
    const { rows, jobs } = setup([shown])
    expect(rows.value[0].canvas).toBeUndefined()
    jobs.value = [{ ...job('b', 'running'), canFocus: true }, shown]
    await nextTick()
    expect(rows.value.map(({ id, canvas }) => [id, canvas])).toEqual([
      ['a', 'shown'],
      ['b', 'available'],
    ])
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

  it('keeps a failed run that the history no longer holds', async () => {
    const { rows, outcome, jobs } = setup([
      job('b', 'running'),
      job('a', 'running'),
    ])
    jobs.value = [job('b', 'running'), job('a', 'failed')]
    await nextTick()
    jobs.value = [job('b', 'running')]
    await nextTick()
    expect(rows.value.map(({ id, status }) => [id, status])).toEqual([
      ['b', 'running'],
      ['a', 'failed'],
    ])
    jobs.value = [job('b', 'completed')]
    await nextTick()
    expect(outcome.value).toBe('failed')
  })

  it('ends as cancelled when the stopped runs drain one at a time', async () => {
    const { outcome, jobs, markStopped } = setup([
      job('c', 'running'),
      job('b', 'running'),
      job('a', 'running'),
    ])
    jobs.value = [job('c', 'running'), job('b', 'running'), job('a', 'failed')]
    await nextTick()
    markStopped(['b', 'c'])
    jobs.value = [
      job('c', 'running'),
      job('b', 'cancelled'),
      job('a', 'failed'),
    ]
    await nextTick()
    jobs.value = [
      job('c', 'cancelled'),
      job('b', 'cancelled'),
      job('a', 'failed'),
    ]
    await nextTick()
    expect(outcome.value).toBe('cancelled')
  })

  it('keeps a stopped run as cancelled until the batch ends', async () => {
    const { rows, outcome, jobs, markStopped } = setup([
      job('b', 'running'),
      job('a', 'running'),
    ])
    markStopped(['a'])
    expect(rows.value.map(({ status }) => status)).toEqual([
      'running',
      'running',
    ])
    jobs.value = [job('b', 'running')]
    await nextTick()
    expect(rows.value[1]).toMatchObject({
      id: 'a',
      status: 'cancelled',
      subtitle: 'Cancelled',
      canCancel: false,
    })
    jobs.value = [job('b', 'completed')]
    await nextTick()
    expect(rows.value).toEqual([])
    expect(outcome.value).toBe('completed')
  })

  it('shows a stopped run as cancelled when the server reports a failure', async () => {
    const { rows, jobs, markStopped } = setup([
      job('b', 'running'),
      job('a', 'running'),
    ])
    markStopped(['a'])
    jobs.value = [job('b', 'running'), job('a', 'failed')]
    await nextTick()
    expect(rows.value[1]).toMatchObject({ id: 'a', status: 'cancelled' })
  })

  it('drops a waiting run that is removed from the queue', async () => {
    const { rows, jobs, markStopped } = setup([
      job('b', 'pending'),
      job('a', 'running'),
    ])
    markStopped(['b'])
    jobs.value = [job('b', 'cancelled'), job('a', 'running')]
    await nextTick()
    expect(rows.value.map(({ id }) => id)).toEqual(['a'])
  })

  it('forgets the stop when new work starts', async () => {
    const { outcome, jobs, markStopped } = setup([job('a', 'running')])
    markStopped(['a'])
    jobs.value = [job('b', 'running'), job('a', 'cancelled')]
    await nextTick()
    jobs.value = [job('b', 'failed'), job('a', 'cancelled')]
    await nextTick()
    expect(outcome.value).toBe('failed')
  })

  it('ends as cancelled when the last runs were stopped, whatever failed before', async () => {
    const { outcome, jobs, markStopped } = setup([job('a', 'running')])
    markStopped(['a'])
    jobs.value = [job('a', 'failed')]
    await nextTick()
    expect(outcome.value).toBe('cancelled')
  })
})
