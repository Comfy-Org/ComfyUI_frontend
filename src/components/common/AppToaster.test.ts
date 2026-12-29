import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import { useToast } from '@/components/ui/toast/toastStore'
import { createToastId } from '@/types/toastId'
import type { ToastId } from '@/types/toastId'

import AppToaster from './AppToaster.vue'

function renderToaster(
  messages = {
    g: { close: 'Close' },
    toastMessages: {
      notificationsLabel: 'Notification',
      notificationsViewportLabel: 'Notifications ({hotkey})',
    },
  },
) {
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: messages },
  })
  return render(AppToaster, { global: { plugins: [i18n] } })
}

function pressEscapePreventedUpstream() {
  const prevent = (event: KeyboardEvent) => event.preventDefault()
  window.addEventListener('keydown', prevent, { capture: true })
  window.dispatchEvent(
    new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Escape',
    }),
  )
  window.removeEventListener('keydown', prevent, { capture: true })
}

describe('AppToaster', () => {
  it('announces errors and warnings assertively and other notifications politely', async () => {
    renderToaster()
    const toast = useToast()

    toast.success('Saved')
    toast.loading('Uploading')
    toast.error('Could not save', { description: 'Disk is full' })
    toast.warning('Pop-up blocked', {
      action: { label: 'Try again', onClick: vi.fn() },
    })
    await nextTick()

    const polite = screen.getByRole('status', { name: 'Notification' })
    const assertive = screen.getByRole('alert', { name: 'Notification' })
    expect(polite).toHaveTextContent('SavedUploading')
    expect(assertive).toHaveTextContent(
      'Could not save. Disk is fullPop-up blocked. Try again',
    )
    expect(polite).toHaveAttribute('aria-atomic', 'false')
    expect(assertive).toHaveAttribute('aria-atomic', 'false')
  })

  it('does not announce a notification again after node picking ends', async () => {
    renderToaster()
    const toast = useToast()
    toast.info('Uploaded')
    await nextTick()
    const announcement = screen.getByText('Uploaded', {
      selector: '[role="status"] > p',
    })

    toast.held = true
    await nextTick()
    toast.held = false
    await nextTick()

    expect(
      screen.getByText('Uploaded', { selector: '[role="status"] > p' }),
    ).toBe(announcement)
  })

  it('waits to announce a notification added while notifications are held', async () => {
    renderToaster()
    const toast = useToast()
    const release = toast.hold()
    toast.success('Build is ready')
    toast.error('Upload failed')
    await nextTick()

    expect(
      screen.queryByText('Build is ready', { selector: '[role="status"] > p' }),
    ).toBeNull()
    expect(
      screen.queryByText('Upload failed', { selector: '[role="alert"] > p' }),
    ).toBeNull()

    release()
    await nextTick()

    expect(
      screen.getByRole('status', { name: 'Notification' }),
    ).toHaveTextContent('Build is ready')
    expect(
      screen.getByRole('alert', { name: 'Notification' }),
    ).toHaveTextContent('Upload failed')
  })

  it('keeps an earlier announcement in place through a hold without repeating it', async () => {
    renderToaster()
    const toast = useToast()
    toast.info('Uploaded')
    await nextTick()
    const announcement = screen.getByText('Uploaded', {
      selector: '[role="status"] > p',
    })

    const release = toast.hold()
    toast.info('Build is ready')
    await nextTick()
    expect(
      screen.getByRole('status', { name: 'Notification' }),
    ).toHaveTextContent(/^Uploaded$/)

    release()
    await nextTick()

    expect(
      screen.getByText('Uploaded', { selector: '[role="status"] > p' }),
    ).toBe(announcement)
    expect(
      screen.getAllByText('Uploaded', { selector: '[role="status"] > p' }),
    ).toHaveLength(1)
  })

  it('keeps a notification announced as it was until a hold ends, then announces its update', async () => {
    renderToaster()
    const toast = useToast()
    const id = createToastId()
    toast.loading('Uploading', { id })
    await nextTick()

    const release = toast.hold()
    toast.success('Upload complete', { id })
    await nextTick()

    const polite = screen.getByRole('status', { name: 'Notification' })
    expect(polite).toHaveTextContent(/^Uploading$/)

    release()
    await nextTick()

    expect(polite).toHaveTextContent(/^Upload complete$/)
  })

  it('renders each notification once outside the live regions', async () => {
    renderToaster()

    useToast().error('Save failed', { description: 'Try another location' })
    await nextTick()
    await vi.advanceTimersByTimeAsync(1000)

    expect(screen.getByTestId('toast')).toHaveAttribute('aria-live', 'off')
    expect(document.body.textContent.match(/Save failed/g)).toHaveLength(2)
  })

  it('runs a notification action from its button', async () => {
    const user = userEvent.setup()
    const onClick = vi.fn()
    renderToaster()

    useToast().warning('Pop-up blocked', {
      action: { label: 'Try again', onClick },
      description: 'Allow pop-ups and try again',
    })
    await nextTick()
    await user.click(screen.getByRole('button', { name: 'Try again' }))

    expect(onClick).toHaveBeenCalledOnce()
    expect(screen.getByTestId('toast')).toHaveTextContent(
      'Pop-up blockedAllow pop-ups and try again',
    )
  })

  it('announces, renders, and runs multiple notification actions', async () => {
    const user = userEvent.setup()
    const manage = vi.fn()
    const disable = vi.fn()
    renderToaster()

    useToast().info('Extension added', {
      actions: [
        { label: 'Manage', onClick: manage },
        { label: 'Disable', onClick: disable },
      ],
    })
    await nextTick()

    expect(
      screen.getByRole('status', { name: 'Notification' }),
    ).toHaveTextContent('Extension added. Manage. Disable')
    await user.click(screen.getByRole('button', { name: 'Manage' }))
    expect(manage).toHaveBeenCalledOnce()
    expect(disable).not.toHaveBeenCalled()

    await user.click(screen.getByRole('button', { name: 'Disable' }))
    expect(manage).toHaveBeenCalledOnce()
    expect(disable).toHaveBeenCalledOnce()
  })

  it('keeps the legacy action before plural actions with repeated labels', async () => {
    const user = userEvent.setup()
    const legacy = vi.fn()
    const plural = vi.fn()
    renderToaster()

    useToast().info('Extension added', {
      action: { label: 'Open', onClick: legacy },
      actions: [{ label: 'Open', onClick: plural }],
    })
    await nextTick()

    const actions = screen.getAllByRole('button', { name: 'Open' })
    await user.click(actions[0])
    expect(legacy).toHaveBeenCalledOnce()
    expect(plural).not.toHaveBeenCalled()

    await user.click(actions[1])
    expect(legacy).toHaveBeenCalledOnce()
    expect(plural).toHaveBeenCalledOnce()
  })

  it('keeps notifications usable when an untyped caller supplies malformed actions', async () => {
    const keep = vi.fn()
    renderToaster()
    const toast = useToast()

    const malformedActions: unknown = [
      null,
      { label: 'Manage' },
      { label: 'Keep', onClick: keep },
    ]
    Reflect.apply(toast.info, toast, [
      'Extension added',
      { actions: malformedActions },
    ])
    const malformedActionsObject: unknown = {
      label: 'Open',
      onClick: vi.fn(),
    }
    Reflect.apply(toast.info, toast, [
      'Workflow saved',
      { actions: malformedActionsObject },
    ])
    await nextTick()

    expect(
      screen.getByRole('status', { name: 'Notification' }),
    ).toHaveTextContent('Extension added. KeepWorkflow saved')
    expect(screen.getAllByTestId('toast')).toHaveLength(2)
    expect(screen.getAllByRole('button', { name: 'Keep' })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Manage' })).toBeNull()
    expect(screen.queryByRole('button', { name: 'Open' })).toBeNull()
  })

  it('keeps notifications usable when an untyped caller supplies a malformed singular action', async () => {
    renderToaster()
    const toast = useToast()

    const malformedAction: unknown = { label: 'Retry' }
    Reflect.apply(toast.info, toast, [
      'Extension added',
      { action: malformedAction },
    ])
    await nextTick()

    expect(
      screen.getByRole('status', { name: 'Notification' }),
    ).toHaveTextContent('Extension added')
    expect(screen.getAllByTestId('toast')).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Retry' })).toBeNull()
  })

  it('uses translated labels for notification regions and close buttons', async () => {
    renderToaster({
      g: { close: 'Fermer' },
      toastMessages: {
        notificationsLabel: 'Notification FR',
        notificationsViewportLabel: 'Notifications FR ({hotkey})',
      },
    })

    useToast().info('Enregistré')
    await nextTick()

    expect(screen.getByRole('button', { name: 'Fermer' })).toBeInTheDocument()
    expect(
      screen.getByRole('region', { name: 'Notifications FR (F8)' }),
    ).toBeInTheDocument()
    expect(
      screen.getByRole('status', { name: 'Notification FR' }),
    ).toHaveTextContent('Enregistré')

    await userEvent.click(screen.getByRole('button', { name: 'Fermer' }))
    expect(useToast().toasts).toEqual([])
  })

  it('keeps a notification above a dialog opened after it', async () => {
    renderToaster()
    useToast().info('Uploading')
    await nextTick()
    render({
      template:
        '<section class="fixed z-overlay" data-testid="existing-overlay" />',
    })
    await nextTick()

    expect(screen.getByTestId('toast-viewport')).toHaveClass('z-toast')
  })

  it('stays out of the modal stacking order while idle', async () => {
    renderToaster()
    const id = useToast().info('Ready')
    await nextTick()

    useToast().dismiss(id)
    await nextTick()

    expect(screen.queryByTestId('toast-viewport')).not.toBeInTheDocument()
  })

  it('drops its notifications when its layout unmounts', async () => {
    const { unmount } = renderToaster()
    useToast().error('Invalid login credentials')
    await nextTick()

    unmount()

    expect(useToast().toasts).toEqual([])
  })

  it.for([
    { name: 'a sticky replacement', elapsed: 0, replacement: undefined },
    { name: 'a reissued timed notification', elapsed: 2500, replacement: 3000 },
  ])(
    'gives $name of an id a fresh lifetime',
    async ({ elapsed, replacement }) => {
      renderToaster()
      const toast = useToast()
      const id = createToastId()
      toast.info('Uploading', { duration: 3000, id })
      await nextTick()
      await vi.advanceTimersByTimeAsync(elapsed)

      toast.error('Upload failed', { duration: replacement, id })
      await nextTick()
      await vi.advanceTimersByTimeAsync(3000 - elapsed + 100)
      await nextTick()

      expect(screen.getByTestId('toast')).toHaveTextContent('Upload failed')
    },
  )

  it('automatically dismisses a timed notification', async () => {
    renderToaster()

    const id = useToast().info('Uploaded', { duration: 1000 })
    await nextTick()
    expect(screen.getByTestId('toast')).toHaveTextContent('Uploaded')

    await vi.advanceTimersByTimeAsync(1000)
    await nextTick()

    expect(screen.queryByTestId('toast')).not.toBeInTheDocument()
    expect(useToast().takeClosedByUser(id)).toBe(false)
  })

  it.for([
    {
      name: 'the pointer closed the last notification',
      pauseAndEmpty: async () => {
        const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
        await user.hover(screen.getByTestId('toast'))
        await user.click(screen.getByRole('button', { name: 'Close' }))
      },
    },
    {
      name: 'the last notification was dismissed while the window was blurred',
      pauseAndEmpty: async (id: ToastId) => {
        window.dispatchEvent(new Event('blur'))
        useToast().dismiss(id)
        await nextTick()
        window.dispatchEvent(new Event('focus'))
      },
    },
  ])('times out later notifications after $name', async ({ pauseAndEmpty }) => {
    renderToaster()
    const id = useToast().loading('Waiting for payment')
    await nextTick()

    await pauseAndEmpty(id)
    await nextTick()
    useToast().success('Payment complete', { duration: 1000 })
    await nextTick()
    await vi.advanceTimersByTimeAsync(1000)
    await nextTick()

    expect(screen.queryByText('Payment complete')).not.toBeInTheDocument()
  })

  it('hides held notifications and restarts their timers when shown', async () => {
    renderToaster()
    const toast = useToast()
    toast.held = true

    toast.info('Uploaded', { duration: 1000 })
    await nextTick()
    await vi.advanceTimersByTimeAsync(5000)
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument()

    toast.held = false
    await nextTick()
    expect(screen.getByTestId('toast')).toHaveTextContent('Uploaded')

    await vi.advanceTimersByTimeAsync(1000)
    await nextTick()
    expect(screen.queryByTestId('toast')).not.toBeInTheDocument()
  })

  it('preserves notifications when Escape is pressed', async () => {
    const user = userEvent.setup()
    renderToaster()

    const toast = useToast()
    toast.info('First')
    toast.warning('Second')
    await nextTick()

    await user.keyboard('{Escape}')

    expect(
      screen.getAllByTestId('toast').map((element) => element.textContent),
    ).toEqual(['First', 'Second'])
  })

  it('does not prevent the default Escape behavior', async () => {
    renderToaster()

    useToast().info('Ready')
    await nextTick()

    const event = new KeyboardEvent('keydown', {
      bubbles: true,
      cancelable: true,
      key: 'Escape',
    })
    window.dispatchEvent(event)

    expect(event.defaultPrevented).toBe(false)
  })

  it('still closes from its button after an Escape handled elsewhere', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    renderToaster()
    useToast().warning('Check settings')
    await nextTick()

    pressEscapePreventedUpstream()
    await user.click(screen.getByRole('button', { name: 'Close' }))

    expect(useToast().toasts).toEqual([])
  })

  it('still times out after an Escape handled elsewhere', async () => {
    renderToaster()
    useToast().info('Uploaded', { duration: 1000 })
    await nextTick()

    pressEscapePreventedUpstream()
    await vi.advanceTimersByTimeAsync(1000)
    await nextTick()

    expect(useToast().toasts).toEqual([])
  })

  it('dismisses a notification from its close button', async () => {
    const user = userEvent.setup()
    renderToaster()

    const id = useToast().warning('Check settings')
    await nextTick()
    await user.click(screen.getByRole('button', { name: 'Close' }))

    expect(screen.queryByText('Check settings')).not.toBeInTheDocument()
    expect(useToast().takeClosedByUser(id)).toBe(true)
  })

  it('cannot swipe away a notification and keeps its text selectable', async () => {
    const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
    renderToaster()
    useToast().error('Sticky', { closable: false })
    await nextTick()
    const notification = screen.getByTestId('toast')
    notification.setPointerCapture = vi.fn()
    notification.releasePointerCapture = vi.fn()
    notification.hasPointerCapture = () => false

    await user.pointer([
      { coords: { x: 0, y: 0 }, keys: '[MouseLeft>]', target: notification },
      { coords: { x: 10, y: 0 } },
      { coords: { x: 80, y: 0 } },
      { keys: '[/MouseLeft]' },
    ])
    await nextTick()

    expect(screen.getByTestId('toast')).toHaveTextContent('Sticky')
    expect(screen.getByTestId('toast').style.userSelect).not.toBe('none')
  })
})
