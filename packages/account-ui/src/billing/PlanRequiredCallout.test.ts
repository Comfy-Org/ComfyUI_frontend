import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'

import PlanRequiredCallout from '#/billing/PlanRequiredCallout.vue'

const FULL_NOTE = {
  title: 'You need a Cloud plan to run workflows on Cloud',
  body: "Buying credits doesn't start a plan.",
  action: 'Choose a plan',
}

const COMPACT_NOTE = {
  title: "You're out of free Cloud runs",
  body: "Buying credits doesn't start a plan.",
  action: 'Choose a Cloud plan',
}

describe('PlanRequiredCallout', () => {
  it('shows the title, body and Choose a plan button', () => {
    render(PlanRequiredCallout, { props: { note: FULL_NOTE } })

    expect(screen.getByRole('note')).toBeTruthy()
    expect(screen.getByText(FULL_NOTE.title)).toBeTruthy()
    expect(screen.getByText(FULL_NOTE.body)).toBeTruthy()
    expect(
      screen
        .getByRole('button', { name: FULL_NOTE.action })
        .getAttribute('data-variant'),
    ).toBe('secondary')
  })

  it('shows only the title and an underlined plan control when compact', () => {
    render(PlanRequiredCallout, {
      props: { note: COMPACT_NOTE, compact: true },
    })

    const action = screen.getByRole('button', { name: COMPACT_NOTE.action })
    expect(screen.getByText(COMPACT_NOTE.title)).toBeTruthy()
    expect(screen.queryByText(COMPACT_NOTE.body)).toBeNull()
    expect(action.getAttribute('data-variant')).toBe('link')
    expect(
      screen.getByText(COMPACT_NOTE.title).compareDocumentPosition(action) &
        Node.DOCUMENT_POSITION_FOLLOWING,
    ).toBeTruthy()
  })

  it('hides the plan control when compact and the note has no action', () => {
    render(PlanRequiredCallout, {
      props: {
        note: { title: COMPACT_NOTE.title, body: '' },
        compact: true,
      },
    })

    expect(screen.getByText(COMPACT_NOTE.title)).toBeTruthy()
    expect(screen.queryByTestId('plan-required-choose-plan')).toBeNull()
  })

  it('emits choosePlan from the compact control', async () => {
    const onChoosePlan = vi.fn()
    render(PlanRequiredCallout, {
      props: { note: COMPACT_NOTE, compact: true, onChoosePlan },
    })

    await userEvent.click(
      screen.getByRole('button', { name: COMPACT_NOTE.action }),
    )

    expect(onChoosePlan).toHaveBeenCalledOnce()
  })
})
