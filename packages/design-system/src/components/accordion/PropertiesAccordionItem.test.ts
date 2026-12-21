import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import PropertiesAccordionItem from './PropertiesAccordionItem.vue'

describe('PropertiesAccordionItem', () => {
  it('explains a disabled section on keyboard focus', async () => {
    const user = userEvent.setup()
    render(PropertiesAccordionItem, {
      props: { disabled: true, label: 'Inputs', tooltip: 'Pick inputs first' },
    })

    await user.tab()

    expect(await screen.findByRole('tooltip')).toHaveTextContent(
      'Pick inputs first',
    )
  })
})
