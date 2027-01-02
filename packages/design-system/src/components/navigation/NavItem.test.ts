import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'

import NavItem from './NavItem.vue'

describe('NavItem', () => {
  it.for(['{Enter}', ' '])(
    'activates with %j after tabbing to the item',
    async (key) => {
      const user = userEvent.setup()
      const onClick = vi.fn()
      render(NavItem, {
        props: { icon: 'icon-[lucide--keyboard]', onClick },
        slots: { default: 'Keybinding' },
      })

      await user.tab()
      expect(screen.getByRole('button', { name: 'Keybinding' })).toHaveFocus()

      await user.keyboard(key)
      expect(onClick).toHaveBeenCalledTimes(1)
    },
  )

  it('forwards attributes from the parent to the nav item', () => {
    render(NavItem, {
      props: { icon: 'icon-[lucide--keyboard]', onClick: () => {} },
      attrs: { 'data-nav-id': 'keybinding' },
      slots: { default: 'Keybinding' },
    })

    expect(screen.getByRole('button', { name: 'Keybinding' })).toHaveAttribute(
      'data-nav-id',
      'keybinding',
    )
  })
})
