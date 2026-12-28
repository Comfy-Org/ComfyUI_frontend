import { render, screen } from '@testing-library/vue'
import {
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuPortal,
  DropdownMenuRoot,
  DropdownMenuTrigger,
} from 'reka-ui'
import { describe, expect, it } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'

const Menu = defineComponent({
  setup: () => () =>
    h(DropdownMenuRoot, { open: true }, () => [
      h(DropdownMenuTrigger, null, () => 'open menu'),
      h(DropdownMenuPortal, null, () =>
        h(DropdownMenuContent, { 'data-testid': 'content' }, () =>
          h(DropdownMenuItem, null, () => 'item'),
        ),
      ),
    ]),
})

describe('reka-ui menu keydown without a key', () => {
  it('ignores a synthetic keydown whose key is undefined', async () => {
    const errors: unknown[] = []
    const { unmount } = render(Menu, {
      global: { config: { errorHandler: (error) => errors.push(error) } },
    })
    await nextTick()

    // Safari autofill and password managers send keydown with no `key`.
    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
    })
    Object.defineProperty(event, 'key', { value: undefined })
    screen.getByTestId('content').dispatchEvent(event)

    expect(errors).toEqual([])
    unmount()
  })
})
