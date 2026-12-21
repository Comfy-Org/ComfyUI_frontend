import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'

import type { RunCapacity } from './runCapacity'
import RunCapacityNote from './RunCapacityNote.vue'

function capacity(overrides: Partial<RunCapacity> = {}): RunCapacity {
  return {
    limit: 3,
    running: 3,
    waiting: 2,
    scope: 'plan',
    offer: { kind: 'upgrade', planName: 'Pro', limit: 5 },
    ...overrides,
  }
}

function renderNote(props: { capacity: RunCapacity; upgradedTo?: number }) {
  return render(RunCapacityNote, { props, global: { plugins: [i18n] } })
}

describe('RunCapacityNote', () => {
  beforeEach(() => {
    i18n.global.locale.value = 'en'
  })

  it('names the limit and the runs an upgrade would start', () => {
    renderNote({ capacity: capacity() })

    expect(screen.getByText('Your plan runs 3 at a time')).toBeInTheDocument()
    expect(
      screen.getByText('Pro runs 5, so 2 more would start now.'),
    ).toBeInTheDocument()
  })

  it('says one at a time when the plan runs a single job', () => {
    renderNote({
      capacity: capacity({
        limit: 1,
        running: 1,
        waiting: 1,
        offer: { kind: 'upgrade', planName: 'Creator', limit: 3 },
      }),
    })

    expect(screen.getByText('Your plan runs one at a time')).toBeInTheDocument()
    expect(
      screen.getByText('Creator runs 3, so 1 more would start now.'),
    ).toBeInTheDocument()
  })

  it('emits upgrade from the upgrade button', async () => {
    const user = userEvent.setup()
    const { emitted } = renderNote({ capacity: capacity() })

    await user.click(screen.getByRole('button', { name: 'Upgrade' }))

    expect(emitted('upgrade')).toHaveLength(1)
  })

  it.for([
    ['an upgrade', {}],
    ['a shared limit', { scope: 'workspace', offer: { kind: 'askOwner' } }],
    ['sales', { scope: 'workspace', offer: { kind: 'contactSales' } }],
    ['a partner node limit', { scope: 'partner', offer: { kind: 'none' } }],
  ] as const)('can be closed when it is about %s', async ([, overrides]) => {
    const user = userEvent.setup()
    const { emitted } = renderNote({ capacity: capacity(overrides) })

    await user.click(screen.getByRole('button', { name: 'Close' }))

    expect(emitted('dismiss')).toHaveLength(1)
  })

  it('offers no button to a member who cannot change the plan', () => {
    renderNote({
      capacity: capacity({
        limit: 25,
        running: 25,
        scope: 'workspace',
        offer: { kind: 'askOwner' },
      }),
    })

    expect(
      screen.getByText('Your workspace runs 25 at a time'),
    ).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Upgrade' })).toBeNull()
  })

  it('emits contactSales for an owner at the top plan', async () => {
    const user = userEvent.setup()
    const { emitted } = renderNote({
      capacity: capacity({
        limit: 25,
        running: 25,
        scope: 'workspace',
        offer: { kind: 'contactSales' },
      }),
    })

    await user.click(screen.getByRole('button', { name: 'Contact sales' }))

    expect(emitted('contactSales')).toHaveLength(1)
  })

  it('explains a partner node limit without an upgrade', async () => {
    const user = userEvent.setup()
    const { emitted } = renderNote({
      capacity: capacity({ scope: 'partner', offer: { kind: 'none' } }),
    })

    await user.click(screen.getByRole('button', { name: 'How limits work' }))

    expect(screen.queryByRole('button', { name: 'Upgrade' })).toBeNull()
    expect(emitted('learnMore')).toHaveLength(1)
  })

  it('renders nothing while there is room to spare', () => {
    renderNote({ capacity: capacity({ running: 2 }) })

    expect(screen.queryByRole('status')).toBeNull()
  })

  it('confirms the new limit after an upgrade', () => {
    renderNote({ capacity: capacity({ limit: 5 }), upgradedTo: 5 })

    expect(screen.getByText('You can now run 5 at once')).toBeInTheDocument()
    expect(screen.queryByRole('button', { name: 'Upgrade' })).toBeNull()
  })
})
