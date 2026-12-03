import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'

import StartScreenEmptyWorkflowRow from './StartScreenEmptyWorkflowRow.vue'

describe('StartScreenEmptyWorkflowRow', () => {
  it('offers an empty workflow and says how to add a node', async () => {
    const { emitted } = render(StartScreenEmptyWorkflowRow, {
      global: { plugins: [i18n] }
    })
    const row = screen.getByRole('button', {
      name: /Start with an empty workflow/
    })

    expect(row).toHaveTextContent('Double-click anywhere to add a node')
    await userEvent.click(row)

    expect(emitted('select')).toHaveLength(1)
  })
})
