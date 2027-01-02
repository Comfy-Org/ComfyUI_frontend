import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { i18n } from '@/i18n'

import BudgetCheckUnavailableDialog from './BudgetCheckUnavailableDialog.vue'

function deadlineIn(seconds: number) {
  return Date.now() + seconds * 1000
}

function renderDialog(retryAfterSeconds: number) {
  const onTryAgain = vi.fn()
  const onClose = vi.fn()
  const { rerender } = render(BudgetCheckUnavailableDialog, {
    props: { availableAt: deadlineIn(retryAfterSeconds), onTryAgain, onClose },
    global: { plugins: [i18n] },
  })
  return { onTryAgain, onClose, rerender }
}

describe('BudgetCheckUnavailableDialog', () => {
  beforeEach(() => {
    vi.useFakeTimers({ toFake: ['Date', 'setInterval', 'clearInterval'] })
  })

  it('says the check failed on our side, without amounts', () => {
    renderDialog(0)

    expect(
      screen.getByRole('heading', { name: "Your workflow didn't run" }),
    ).toBeVisible()
    expect(
      screen.getByText(
        "We couldn't check budgets just now. This is a problem on our side, not your budget.",
      ),
    ).toBeVisible()
    expect(screen.queryByText(/credits/)).toBeNull()
  })

  it('keeps Try again off until Retry-After passes', async () => {
    renderDialog(2)

    expect(
      screen.getByRole('button', { name: 'Try again in 2s' }),
    ).toBeDisabled()

    await vi.advanceTimersByTimeAsync(1000)
    expect(
      screen.getByRole('button', { name: 'Try again in 1s' }),
    ).toBeDisabled()

    await vi.advanceTimersByTimeAsync(1000)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
  })

  it('restarts the countdown when a later outage replaces the open one', async () => {
    const { rerender } = renderDialog(1)
    await vi.advanceTimersByTimeAsync(1000)
    expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()

    await rerender({ availableAt: deadlineIn(3) })

    expect(
      screen.getByRole('button', { name: 'Try again in 3s' }),
    ).toBeDisabled()
  })

  it.for([
    { state: 'active', initialSeconds: 5, elapsedMs: 500 },
    { state: 'expired', initialSeconds: 1, elapsedMs: 1500 },
  ])(
    'restarts at 3s and counts down to the deadline when replacing an $state countdown mid-interval',
    async ({ initialSeconds, elapsedMs }) => {
      const { rerender } = renderDialog(initialSeconds)
      await vi.advanceTimersByTimeAsync(elapsedMs)

      await rerender({ availableAt: deadlineIn(3) })
      expect(
        screen.getByRole('button', { name: 'Try again in 3s' }),
      ).toBeDisabled()

      await vi.advanceTimersByTimeAsync(1000)
      expect(
        screen.getByRole('button', { name: 'Try again in 2s' }),
      ).toBeDisabled()

      await vi.advanceTimersByTimeAsync(1000)
      expect(
        screen.getByRole('button', { name: 'Try again in 1s' }),
      ).toBeDisabled()

      await vi.advanceTimersByTimeAsync(1000)
      expect(screen.getByRole('button', { name: 'Try again' })).toBeEnabled()
    },
  )

  it('never resubmits on its own', async () => {
    const { onTryAgain } = renderDialog(1)

    await vi.advanceTimersByTimeAsync(5000)

    expect(onTryAgain).not.toHaveBeenCalled()
  })

  it('closes and resubmits once when Try again is clicked', async () => {
    const { onTryAgain, onClose } = renderDialog(0)
    const user = userEvent.setup({
      advanceTimers: (ms) => vi.advanceTimersByTime(ms),
    })

    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(onClose).toHaveBeenCalledOnce()
    expect(onTryAgain).toHaveBeenCalledOnce()
  })
})
