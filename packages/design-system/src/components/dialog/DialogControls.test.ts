import Button from '@comfyorg/design-system/button/Button'
import Dialog from '@comfyorg/design-system/dialog/Dialog'
import DialogClose from '@comfyorg/design-system/dialog/DialogClose'
import DialogMaximize from '@comfyorg/design-system/dialog/DialogMaximize'
import DialogPanel from '@comfyorg/design-system/dialog/DialogPanel'
import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { expect, it, vi } from 'vitest'
import { ref } from 'vue'

it.for([
  { name: 'default button', content: '' },
  { name: 'custom button', content: '<Button>Custom close</Button>' },
])(
  'forwards native labels to the $name and closes its dialog',
  async ({ content }) => {
    const onUpdateOpen = vi.fn()
    render({
      components: { Button, Dialog, DialogClose },
      setup: () => ({ onUpdateOpen }),
      template: `
      <Dialog open @update:open="onUpdateOpen">
        <DialogClose aria-label="Dismiss settings">${content}</DialogClose>
      </Dialog>
    `,
    })

    await userEvent.click(
      screen.getByRole('button', { name: 'Dismiss settings' }),
    )

    expect(onUpdateOpen).toHaveBeenCalledWith(false)
  },
)

it('lets a caller rename the style hook of the default close button', () => {
  render({
    components: { Dialog, DialogClose },
    template: `
      <Dialog open>
        <DialogClose aria-label="Dismiss settings" data-slot="special-close" />
      </Dialog>
    `,
  })

  expect(
    screen.getByRole('button', { name: 'Dismiss settings' }),
  ).toHaveAttribute('data-slot', 'special-close')
})

it('uses the supplied panel close label and calls its close handler', async () => {
  const onClose = vi.fn()
  render({
    components: { Dialog, DialogPanel },
    setup: () => ({ onClose }),
    template: `
      <Dialog open>
        <DialogPanel close-label="Dismiss panel" :on-close="onClose">
          <template #title>Settings</template>
        </DialogPanel>
      </Dialog>
    `,
  })

  await userEvent.click(screen.getByRole('button', { name: 'Dismiss panel' }))

  expect(onClose).toHaveBeenCalledOnce()
})

it('switches supplied maximize labels with maximized state and emits toggle', async () => {
  render({
    components: { DialogMaximize },
    setup: () => ({ maximized: ref(false) }),
    template: `
      <DialogMaximize
        :maximized="maximized"
        :aria-label="maximized ? 'Shrink settings' : 'Expand settings'"
        @toggle="maximized = !maximized"
      />
    `,
  })

  await userEvent.click(screen.getByRole('button', { name: 'Expand settings' }))
  expect(screen.getByRole('button', { name: 'Shrink settings' })).toBeVisible()
  await userEvent.click(screen.getByRole('button', { name: 'Shrink settings' }))
  expect(screen.getByRole('button', { name: 'Expand settings' })).toBeVisible()
})
