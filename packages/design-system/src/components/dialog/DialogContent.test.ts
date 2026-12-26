import Dialog from '@comfyorg/design-system/dialog/Dialog'
import DialogContent from '@comfyorg/design-system/dialog/DialogContent'
import DialogTitle from '@comfyorg/design-system/dialog/DialogTitle'
import userEvent from '@testing-library/user-event'
import { render, screen, waitFor } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick } from 'vue'

const TestDialog = defineComponent({
  components: { Dialog, DialogContent, DialogTitle },
  props: { autofocus: Boolean },
  template: `
    <Dialog open>
      <DialogContent :aria-describedby="undefined">
        <DialogTitle>Search nodes</DialogTitle>
        <input aria-label="Add a node" :autofocus="autofocus" />
        <button>Other control</button>
      </DialogContent>
    </Dialog>
  `,
})

const SurfaceDialog = defineComponent({
  components: { Dialog, DialogContent, DialogTitle },
  props: {
    surface: {
      type: String as () => 'card' | 'none',
      default: 'card',
    },
    mobileFullscreen: { type: Boolean, default: undefined },
  },
  template: `
    <Dialog open>
      <DialogContent
        :surface="surface"
        :mobile-fullscreen="mobileFullscreen"
        :aria-describedby="undefined"
      >
        <DialogTitle>Surface dialog</DialogTitle>
      </DialogContent>
    </Dialog>
  `,
})

const OmittedMobileFullscreenDialog = defineComponent({
  components: { Dialog, DialogContent, DialogTitle },
  template: `
    <Dialog open>
      <DialogContent surface="card" :aria-describedby="undefined">
        <DialogTitle>Omitted prop dialog</DialogTitle>
      </DialogContent>
    </Dialog>
  `,
})

type MediaListener = {
  query: string
  callback: (event: MediaQueryListEvent) => void
}

function notifyMediaListeners(listeners: Set<MediaListener>, mobile: boolean) {
  for (const { query, callback } of listeners) {
    callback({
      matches: mobile && query.includes('max-width: 639'),
      media: query,
    } as MediaQueryListEvent)
  }
}

function removeMediaListener(
  listeners: Set<MediaListener>,
  callback: (event: MediaQueryListEvent) => void,
) {
  for (const entry of listeners) {
    if (entry.callback === callback) listeners.delete(entry)
  }
}

const GrowingDialog = defineComponent({
  components: { Dialog, DialogContent, DialogTitle },
  props: { growsDown: Boolean },
  template: `
    <Dialog open>
      <DialogContent :grows-down="growsDown" :aria-describedby="undefined">
        <DialogTitle>Add credits</DialogTitle>
      </DialogContent>
    </Dialog>
  `,
})

describe('DialogContent', () => {
  it.for([
    { height: 300, top: '250px', maxHeight: 'calc(100dvh - 266px)' },
    { height: 900, top: '16px', maxHeight: 'calc(100dvh - 32px)' },
  ])(
    'pins a $height px tall growsDown dialog at top $top',
    async ({ height, top, maxHeight }) => {
      vi.stubGlobal('innerHeight', 800)
      vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(
        height,
      )

      render(GrowingDialog, { props: { growsDown: true } })

      await waitFor(() =>
        expect(screen.getByRole('dialog').style).toMatchObject({
          top,
          maxHeight,
        }),
      )
    },
  )

  it('moves a growsDown dialog back into view when the window shrinks', async () => {
    vi.stubGlobal('innerHeight', 1800)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(400)
    render(GrowingDialog, { props: { growsDown: true } })
    const dialog = screen.getByRole('dialog')
    await waitFor(() => expect(dialog.style.top).toBe('700px'))

    vi.stubGlobal('innerHeight', 600)
    window.dispatchEvent(new Event('resize'))

    await waitFor(() =>
      expect(dialog.style).toMatchObject({
        top: '100px',
        maxHeight: 'calc(100dvh - 116px)',
      }),
    )
  })

  it('fills the viewport on mobile for card dialogs', async () => {
    render(SurfaceDialog)
    await nextTick()

    expect(screen.getByRole('dialog')).toHaveClass(
      'max-sm:inset-0',
      'max-sm:h-dvh',
      'max-sm:w-screen',
      'max-sm:max-w-none',
      'max-sm:rounded-none',
      'max-sm:border-0',
    )
  })

  it('fills the viewport on short landscape phones', async () => {
    const matchMediaSpy = vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          media: query,
          matches: query.includes('(max-height: 500px) and (pointer: coarse)'),
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as MediaQueryList,
    )
    try {
      render(SurfaceDialog)
      await nextTick()

      expect(screen.getByRole('dialog')).toHaveClass(
        'inset-0',
        'h-dvh',
        'w-screen',
        'max-w-none',
        'rounded-none',
        'border-0',
      )
    } finally {
      matchMediaSpy.mockRestore()
    }
  })

  it('suppresses pinned geometry on short landscape phones', async () => {
    const matchMediaSpy = vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          media: query,
          matches: query.includes('(max-height: 500px) and (pointer: coarse)'),
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as MediaQueryList,
    )
    vi.stubGlobal('innerHeight', 390)
    try {
      render(GrowingDialog, { props: { growsDown: true } })
      await nextTick()

      const dialog = screen.getByRole('dialog')
      expect(dialog).toHaveClass('inset-0')
      expect(dialog.style.top).toBe('')
      expect(dialog.style.maxHeight).toBe('')
    } finally {
      matchMediaSpy.mockRestore()
      vi.unstubAllGlobals()
    }
  })

  it('fills the viewport when a surfaced dialog omits mobileFullscreen', async () => {
    render(OmittedMobileFullscreenDialog)
    await nextTick()

    expect(screen.getByRole('dialog')).toHaveClass(
      'max-sm:inset-0',
      'max-sm:h-dvh',
      'max-sm:w-screen',
    )
  })

  it('suppresses pinned geometry for fullscreen growsDown dialogs on mobile', async () => {
    vi.spyOn(window, 'matchMedia').mockImplementation(
      (query) =>
        ({
          media: query,
          matches: query.includes('max-width: 639'),
          onchange: null,
          addListener: vi.fn(),
          removeListener: vi.fn(),
          addEventListener: vi.fn(),
          removeEventListener: vi.fn(),
          dispatchEvent: vi.fn(),
        }) as MediaQueryList,
    )
    vi.stubGlobal('innerHeight', 800)
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockReturnValue(300)
    render(GrowingDialog, { props: { growsDown: true } })
    await nextTick()

    const dialog = screen.getByRole('dialog')
    expect(dialog).toHaveClass('max-sm:inset-0')
    expect(dialog.style.top).toBe('')
    expect(dialog.style.maxHeight).toBe('')
  })

  it('re-measures a growsDown dialog after leaving mobile fullscreen', async () => {
    let mobile = true
    const listeners = new Set<MediaListener>()
    vi.spyOn(window, 'matchMedia').mockImplementation((query) => {
      const mql = {
        get matches() {
          return mobile && query.includes('max-width: 639')
        },
        media: query,
        onchange: null,
        addListener: (cb: (event: MediaQueryListEvent) => void) => {
          listeners.add({ query, callback: cb })
        },
        removeListener: (cb: (event: MediaQueryListEvent) => void) => {
          removeMediaListener(listeners, cb)
        },
        addEventListener: (
          _type: string,
          cb: (event: MediaQueryListEvent) => void,
        ) => {
          listeners.add({ query, callback: cb })
        },
        removeEventListener: (
          _type: string,
          cb: (event: MediaQueryListEvent) => void,
        ) => {
          removeMediaListener(listeners, cb)
        },
        dispatchEvent: vi.fn(),
      } as unknown as MediaQueryList
      return mql
    })
    vi.stubGlobal('innerHeight', 800)
    let height = 800
    vi.spyOn(HTMLElement.prototype, 'offsetHeight', 'get').mockImplementation(
      () => height,
    )
    render(GrowingDialog, { props: { growsDown: true } })
    await nextTick()

    const dialog = screen.getByRole('dialog')
    expect(dialog.style.top).toBe('')
    expect(dialog.style.maxHeight).toBe('')

    mobile = false
    height = 300
    notifyMediaListeners(listeners, mobile)

    await waitFor(() =>
      expect(dialog.style).toMatchObject({
        top: '250px',
        maxHeight: 'calc(100dvh - 266px)',
      }),
    )
  })

  it('keeps surface none dialogs floating unless mobileFullscreen is set', async () => {
    render(SurfaceDialog, { props: { surface: 'none' } })
    await nextTick()

    expect(screen.getByRole('dialog')).not.toHaveClass('max-sm:inset-0')
  })

  it('fills the viewport for surface none dialogs when mobileFullscreen is set', async () => {
    render(SurfaceDialog, {
      props: { surface: 'none', mobileFullscreen: true },
    })
    await nextTick()

    expect(screen.getByRole('dialog')).toHaveClass(
      'max-sm:inset-0',
      'max-sm:h-dvh',
      'max-sm:w-screen',
    )
  })

  it('leaves a dialog without growsDown centred', async () => {
    render(GrowingDialog)
    await nextTick()

    expect(screen.getByRole('dialog').style.top).toBe('')
  })

  it.for([
    { autofocus: true, focusedRole: 'textbox' },
    { autofocus: false, focusedRole: 'dialog' },
  ])(
    'focuses $focusedRole when focus falls back to the container with autofocus=$autofocus',
    async ({ autofocus, focusedRole }) => {
      render(TestDialog, { props: { autofocus } })
      await waitFor(() => expect(screen.getByRole('textbox')).toHaveFocus())

      screen.getByRole('dialog').focus()

      expect(screen.getByRole(focusedRole)).toHaveFocus()
    },
  )

  it('does not redirect focus from another control inside the dialog', async () => {
    const user = userEvent.setup()
    render(TestDialog, { props: { autofocus: true } })
    await waitFor(() => expect(screen.getByRole('textbox')).toHaveFocus())

    await user.click(screen.getByRole('button', { name: 'Other control' }))

    expect(screen.getByRole('button', { name: 'Other control' })).toHaveFocus()
  })
})
