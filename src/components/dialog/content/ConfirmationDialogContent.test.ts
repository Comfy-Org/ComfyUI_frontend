import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import type { ComponentProps } from 'vue-component-type-helpers'
import { createI18n } from 'vue-i18n'

import { useDialogStore } from '@/stores/dialogStore'

import ConfirmationDialogContent from './ConfirmationDialogContent.vue'

type Props = ComponentProps<typeof ConfirmationDialogContent>

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: {
        cancel: 'Cancel',
        confirm: 'Confirm',
        delete: 'Delete',
        overwrite: 'Overwrite',
        save: 'Save',
        no: 'No',
        ok: 'OK',
        close: 'Close',
      },
      desktopMenu: {
        reinstall: 'Reinstall',
      },
    },
  },
  missingWarn: false,
  fallbackWarn: false,
})

describe('ConfirmationDialogContent', () => {
  function renderComponent(props: Partial<Props> = {}) {
    const user = userEvent.setup()
    render(ConfirmationDialogContent, {
      global: { plugins: [i18n] },
      props: {
        message: 'Test message',
        type: 'default',
        onConfirm: vi.fn(),
        ...props,
      } as Props,
    })
    return { user }
  }

  it('renders long messages without breaking layout', () => {
    const longFilename =
      'workflow_checkpoint_' + 'a'.repeat(200) + '.safetensors'
    renderComponent({ message: longFilename })
    expect(screen.getByText(longFilename)).toBeInTheDocument()
  })

  it('renders the hint as a status alert when provided', () => {
    renderComponent({ hint: 'This action cannot be undone.' })
    const status = screen.getByRole('status')
    expect(status).toHaveTextContent('This action cannot be undone.')
  })

  it('does not render a status alert when hint is omitted', () => {
    renderComponent()
    expect(screen.queryByRole('status')).not.toBeInTheDocument()
  })

  describe('button surface per type', () => {
    it("type='default' renders Cancel and Confirm", () => {
      renderComponent({ type: 'default' })
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Confirm' }),
      ).toBeInTheDocument()
    })

    it("type='delete' renders Cancel and Delete", () => {
      renderComponent({ type: 'delete' })
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Delete' })).toBeInTheDocument()
    })

    it("type='overwrite' renders Cancel and Overwrite", () => {
      renderComponent({ type: 'overwrite' })
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
      expect(
        screen.getByRole('button', { name: 'Overwrite' }),
      ).toBeInTheDocument()
    })

    it("type='dirtyClose' renders No and Save (no Cancel)", () => {
      renderComponent({ type: 'dirtyClose' })
      expect(
        screen.queryByRole('button', { name: 'Cancel' }),
      ).not.toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'No' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument()
    })

    it("type='discardClose' renders Cancel and Close (no Save)", () => {
      renderComponent({ type: 'discardClose' })
      expect(screen.getByRole('button', { name: 'Cancel' })).toBeInTheDocument()
      expect(screen.getByRole('button', { name: 'Close' })).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Save' }),
      ).not.toBeInTheDocument()
    })

    it("type='info' renders only OK (no Cancel)", () => {
      renderComponent({ type: 'info' })
      expect(screen.getByRole('button', { name: 'OK' })).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Cancel' }),
      ).not.toBeInTheDocument()
    })
  })

  it.for(['default', 'explicitCancel'] as const)(
    'Confirm approves and closes a %s dialog',
    async (type) => {
      const onConfirm = vi.fn()
      const { user } = renderComponent({ type, onConfirm })
      const closeSpy = vi.spyOn(useDialogStore(), 'closeDialog')

      await user.click(screen.getByRole('button', { name: 'Confirm' }))

      expect(onConfirm).toHaveBeenCalledWith(true)
      expect(closeSpy).toHaveBeenCalledOnce()
    },
  )

  it('distinguishes a Cancel click from dismissal only when requested', async () => {
    const onConfirm = vi.fn()
    const { user } = renderComponent({ type: 'explicitCancel', onConfirm })
    const closeSpy = vi.spyOn(useDialogStore(), 'closeDialog')

    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(onConfirm).toHaveBeenCalledWith(false)
    expect(closeSpy).toHaveBeenCalledOnce()
  })

  it('keeps Cancel as a dismissal for default dialogs', async () => {
    const onConfirm = vi.fn()
    const { user } = renderComponent({ type: 'default', onConfirm })

    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(onConfirm).not.toHaveBeenCalled()
  })

  describe('dirtyClose deny label', () => {
    it('uses the provided denyLabel for the deny button', () => {
      renderComponent({ type: 'dirtyClose', denyLabel: 'Sign out anyway' })
      expect(screen.getByText('Sign out anyway')).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'No' }),
      ).not.toBeInTheDocument()
    })

    it('calls onConfirm(false) when deny is clicked', async () => {
      const onConfirm = vi.fn()
      const { user } = renderComponent({
        type: 'dirtyClose',
        denyLabel: 'Close anyway',
        onConfirm,
      })

      await user.click(screen.getByRole('button', { name: 'Close anyway' }))

      expect(onConfirm).toHaveBeenCalledWith(false)
    })

    it('calls onConfirm(true) when save is clicked', async () => {
      const onConfirm = vi.fn()
      const { user } = renderComponent({ type: 'dirtyClose', onConfirm })

      await user.click(screen.getByRole('button', { name: 'Save' }))

      expect(onConfirm).toHaveBeenCalledWith(true)
    })

    it('uses the provided confirmLabel for the save button', async () => {
      const onConfirm = vi.fn()
      const { user } = renderComponent({
        type: 'dirtyClose',
        confirmLabel: 'Save and switch',
        onConfirm,
      })

      await user.click(screen.getByRole('button', { name: 'Save and switch' }))

      expect(onConfirm).toHaveBeenCalledWith(true)
    })
  })

  describe('discardClose', () => {
    it('uses the provided confirmLabel and calls onConfirm(true)', async () => {
      const onConfirm = vi.fn()
      const { user } = renderComponent({
        type: 'discardClose',
        confirmLabel: 'Close anyway',
        onConfirm,
      })

      await user.click(screen.getByRole('button', { name: 'Close anyway' }))

      expect(onConfirm).toHaveBeenCalledWith(true)
    })

    it('treats Cancel as a dismissal and closes the dialog without calling onConfirm', async () => {
      const onConfirm = vi.fn()
      const { user } = renderComponent({
        type: 'discardClose',
        confirmLabel: 'Close anyway',
        onConfirm,
      })
      const closeSpy = vi.spyOn(useDialogStore(), 'closeDialog')

      await user.click(screen.getByRole('button', { name: 'Cancel' }))

      expect(onConfirm).not.toHaveBeenCalled()
      expect(closeSpy).toHaveBeenCalledOnce()
    })
  })
})
