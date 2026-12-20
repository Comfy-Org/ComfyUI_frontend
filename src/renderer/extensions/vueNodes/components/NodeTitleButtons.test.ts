import { render, screen } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { describe, expect, it } from 'vitest'

import { LGraphButton } from '@/lib/litegraph/src/litegraph'

import NodeTitleButtons from './NodeTitleButtons.vue'

describe('NodeTitleButtons', () => {
  it('names each button by its label, or by its name when it has none, and emits the clicked button', async () => {
    const help = new LGraphButton({
      name: 'help',
      text: '\ue93b',
      label: 'Show help',
      iconClass: 'icon-[lucide--circle-help]',
    })
    const pin = new LGraphButton({
      name: 'pin',
      text: '',
      iconClass: 'icon-[lucide--pin]',
    })
    const { emitted } = render(NodeTitleButtons, {
      props: { buttons: [help, pin] },
    })

    expect(screen.getByRole('button', { name: 'Show help' })).toHaveAttribute(
      'data-node-tooltip',
      'Show help',
    )
    await userEvent.click(screen.getByRole('button', { name: 'pin' }))

    expect(emitted('click')).toEqual([[pin]])
  })
})
