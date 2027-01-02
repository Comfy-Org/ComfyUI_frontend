import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it } from 'vitest'

import LeftSidePanel from './LeftSidePanel.vue'

describe('navigation group headings', () => {
  it('toggles a collapsible group with the keyboard', async () => {
    const user = userEvent.setup()
    render(LeftSidePanel, {
      props: {
        navItems: [
          {
            title: 'Models',
            collapsible: true,
            items: [
              { id: 'image', label: 'Image', icon: 'icon-[lucide--image]' },
            ],
          },
        ],
      },
    })

    await user.tab()
    const group = screen.getByRole('button', { name: 'Models' })
    expect(group).toHaveFocus()
    expect(group).toHaveAttribute('aria-expanded', 'true')

    await user.keyboard('{Enter}')
    expect(group).toHaveAttribute('aria-expanded', 'false')
    expect(
      screen.queryByRole('button', { name: 'Image' }),
    ).not.toBeInTheDocument()

    await user.keyboard(' ')
    expect(group).toHaveAttribute('aria-expanded', 'true')
    expect(screen.getByRole('button', { name: 'Image' })).toBeVisible()
  })
})
