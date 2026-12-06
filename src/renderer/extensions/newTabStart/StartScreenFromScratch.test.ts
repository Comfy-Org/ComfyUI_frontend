import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'

import StartScreenFromScratch from './StartScreenFromScratch.vue'

describe('StartScreenFromScratch', () => {
  it('offers an empty workflow under Start from scratch and says how to add a node', async () => {
    const { emitted } = render(StartScreenFromScratch, {
      global: { plugins: [i18n] }
    })
    const row = screen.getByRole('button', { name: /Empty workflow/ })

    expect(
      screen.getByRole('heading', { name: 'Start from scratch' })
    ).toBeVisible()
    expect(row).toHaveTextContent('Double-click anywhere to add a node')
    await userEvent.click(row)

    expect(emitted('select')).toHaveLength(1)
  })
})
