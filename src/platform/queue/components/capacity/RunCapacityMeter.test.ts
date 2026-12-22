import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'

import type { RunCapacity } from './runCapacity'
import RunCapacityMeter from './RunCapacityMeter.vue'

function capacity(overrides: Partial<RunCapacity> = {}): RunCapacity {
  return {
    limit: 3,
    running: 2,
    waiting: 0,
    scope: 'plan',
    offer: { kind: 'none' },
    ...overrides,
  }
}

function renderMeter(props: {
  capacity: RunCapacity
  queued?: number
  textOnly?: boolean
}) {
  return render(RunCapacityMeter, { props, global: { plugins: [i18n] } })
}

describe('RunCapacityMeter', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('names the running runs against the limit', () => {
    renderMeter({ capacity: capacity() })

    expect(screen.getByText('2 of 3 running')).toBeInTheDocument()
    expect(screen.getByRole('meter')).toHaveAttribute('aria-valuenow', '2')
  })

  it('adds the waiting runs', () => {
    renderMeter({ capacity: capacity({ running: 3, waiting: 2 }) })

    expect(screen.getByText('· 2 waiting')).toBeInTheDocument()
  })

  it('says one at a time on a limit of one', () => {
    renderMeter({ capacity: capacity({ limit: 1, running: 1 }) })

    expect(screen.getByText('One run at a time')).toBeInTheDocument()
  })

  it('counts every queued run, not only the ones the limit holds', () => {
    renderMeter({ capacity: capacity({ running: 3, waiting: 1 }), queued: 4 })

    expect(screen.getByText('· 4 waiting')).toBeInTheDocument()
  })

  it('leaves out the gauge when only the count is needed', () => {
    renderMeter({ capacity: capacity(), textOnly: true })

    expect(screen.getByText('2 of 3 running')).toBeInTheDocument()
    expect(screen.queryByTestId('run-capacity-segment')).toBeNull()
  })

  it.for([3, 10])('draws one segment per slot at a limit of %i', (limit) => {
    renderMeter({ capacity: capacity({ limit }) })

    expect(screen.getAllByTestId('run-capacity-segment')).toHaveLength(limit)
    expect(screen.queryByTestId('run-capacity-bar')).toBeNull()
  })

  it.for([
    { limit: 11, running: 11, width: '100%' },
    { limit: 25, running: 5, width: '20%' },
  ])(
    'draws one bar filled to $width at a limit of $limit',
    ({ limit, running, width }) => {
      renderMeter({ capacity: capacity({ limit, running }) })

      expect(screen.queryAllByTestId('run-capacity-segment')).toHaveLength(0)
      expect(screen.getByTestId('run-capacity-bar')).toHaveStyle({ width })
    },
  )
})
