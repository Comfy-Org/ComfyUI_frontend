import { reportError } from '@comfyorg/telemetry/reportError'
import { render, screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { getActivePinia } from 'pinia'
import { assert, describe, expect, it, vi } from 'vitest'
import { createI18n } from 'vue-i18n'

import GlobalDialog from '@/components/dialog/GlobalDialog.vue'

import { createComfyApi } from '@/platform/nodeApi/v4/comfyApi'
import type {
  DialogDef,
  GraphOverlayKeyEvent
} from '@/platform/nodeApi/v4/types'
import { useDialogStore } from '@/stores/dialogStore'

function uiApi() {
  return createComfyApi({ getGraph: () => null }).comfy.ui
}

function dialog(overrides: Partial<DialogDef> = {}): DialogDef {
  return {
    key: 'MyPack.settings',
    title: 'My settings',
    render: vi.fn((container: HTMLElement) => {
      container.textContent = 'pack form'
    }),
    destroy: vi.fn(),
    ...overrides
  }
}

function openDialog(key: string) {
  const found = useDialogStore().dialogStack.find((entry) => entry.key === key)
  assert(found, `no dialog ${key}`)
  return found
}

function showContent(key: string) {
  const { component, contentProps } = openDialog(key)
  return render(component, { props: contentProps })
}

async function openPrompt() {
  return vi.waitFor(() => openDialog('global-prompt'))
}

describe('dialogs', () => {
  it('opens a dialog under the extension key and renders the pack content', () => {
    const definition = dialog()
    uiApi().showDialog(definition)

    const shown = showContent('extension-MyPack.settings')

    expect(openDialog('extension-MyPack.settings').title).toBe('My settings')
    expect(shown.container.textContent).toBe('pack form')
    expect(definition.render).toHaveBeenCalledOnce()
  })

  it('closes the dialog, calling destroy once when its content goes', () => {
    const definition = dialog()
    const handle = uiApi().showDialog(definition)
    const shown = showContent('extension-MyPack.settings')

    handle.close()
    shown.unmount()
    handle.close()

    expect(useDialogStore().dialogStack).toEqual([])
    expect(definition.destroy).toHaveBeenCalledOnce()
  })

  it('raises the dialog already open under the key instead of opening another', () => {
    const ui = uiApi()
    const first = dialog()
    const second = dialog({ title: 'Second' })
    ui.showDialog(first)

    const handle = ui.showDialog(second)
    showContent('extension-MyPack.settings')
    handle.close()

    expect(first.render).toHaveBeenCalledOnce()
    expect(second.render).not.toHaveBeenCalled()
    expect(useDialogStore().dialogStack).toEqual([])
  })

  it('leaves a later dialog under the same key open when an old handle closes', () => {
    const ui = uiApi()
    const old = ui.showDialog(dialog())
    old.close()
    ui.showDialog(dialog({ title: 'Later' }))

    old.close()

    expect(openDialog('extension-MyPack.settings').title).toBe('Later')
  })

  it('reports a render that throws, and keeps the dialog open', () => {
    const broken = new Error('pack render failed')
    uiApi().showDialog(
      dialog({
        render: () => {
          throw broken
        }
      })
    )

    showContent('extension-MyPack.settings')

    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      broken,
      expect.objectContaining({ tags: { event: 'ui.showDialog' } })
    )
    expect(useDialogStore().dialogStack).toHaveLength(1)
  })

  it.for([
    {
      name: 'no dialog',
      value: 'MyPack.settings',
      needs: 'a dialog as a plain object'
    },
    {
      name: 'a field a dialog does not have',
      value: { ...dialog(), onClose: () => {} },
      needs: 'a dialog of key, title, render, destroy, onKeyDown only'
    },
    {
      name: 'an empty key',
      value: dialog({ key: '' }),
      needs: 'key as a non-empty string'
    },
    {
      name: 'a title that is not text',
      value: { ...dialog(), title: 3 },
      needs: 'title as a string'
    },
    {
      name: 'no render function',
      value: { ...dialog(), render: undefined },
      needs: 'render as a function'
    },
    {
      name: 'a key handler that is not a function',
      value: { ...dialog(), onKeyDown: 'close' },
      needs: 'onKeyDown as a function'
    }
  ])('refuses $name, and opens nothing', ({ value, needs }) => {
    const ui = uiApi()

    expect(() => Reflect.apply(ui.showDialog, ui, [value])).toThrow(
      expect.objectContaining({
        message: expect.stringContaining(`ui.showDialog needs ${needs}, not `)
      })
    )
    expect(useDialogStore().dialogStack).toEqual([])
  })
})

describe('a dialog’s keys, in the host dialog', () => {
  const i18n = createI18n({
    legacy: false,
    locale: 'en',
    messages: { en: { g: { close: 'Close' } } }
  })

  async function shownWithKeys() {
    render(GlobalDialog, { global: { plugins: [getActivePinia()!, i18n] } })
    const keys: GraphOverlayKeyEvent[] = []
    const definition = dialog({
      render: (container) => {
        const field = document.createElement('input')
        field.setAttribute('aria-label', 'Pack field')
        container.append(field)
      },
      onKeyDown: (event) => keys.push(event)
    })
    uiApi().showDialog(definition)
    const field = await screen.findByLabelText('Pack field')
    return { keys, field, definition }
  }

  it('gives the pack each key pressed in the dialog as a frozen copy of the key and its modifiers', async () => {
    const { keys, field } = await shownWithKeys()
    const user = userEvent.setup()
    field.focus()

    await user.keyboard('a{Control>}s{/Control}')

    expect(keys).toEqual([
      {
        key: 'a',
        repeat: false,
        ctrlKey: false,
        metaKey: false,
        shiftKey: false
      },
      {
        key: 'Control',
        repeat: false,
        ctrlKey: true,
        metaKey: false,
        shiftKey: false
      },
      {
        key: 's',
        repeat: false,
        ctrlKey: true,
        metaKey: false,
        shiftKey: false
      }
    ])
    expect(keys.every((event) => Object.isFrozen(event))).toBe(true)
    expect(keys.every((event) => !('target' in event))).toBe(true)
    expect(field).toHaveValue('a')
    expect(field).toHaveFocus()
  })

  it('gives the pack a key pressed on the host’s own part of the dialog, such as its close button', async () => {
    const { keys } = await shownWithKeys()
    const user = userEvent.setup()
    screen.getByRole('button', { name: 'Close' }).focus()

    await user.keyboard('x')

    expect(keys.map(({ key }) => key)).toEqual(['x'])
  })

  it('keeps Escape for the host, which closes the dialog without telling the pack the key', async () => {
    const { keys, field, definition } = await shownWithKeys()
    const user = userEvent.setup()
    field.focus()

    await user.keyboard('{Escape}')

    await waitFor(() =>
      expect(useDialogStore().isDialogOpen('extension-MyPack.settings')).toBe(
        false
      )
    )
    expect(keys).toEqual([])
    await waitFor(() => expect(definition.destroy).toHaveBeenCalledOnce())
  })
})

describe('prompts', () => {
  it('asks the user with the host prompt and resolves what they enter', async () => {
    const answer = uiApi().prompt({
      label: 'Strength',
      value: '0.5',
      placeholder: 'A number'
    })

    const shown = await openPrompt()
    expect(shown.title).toBe('Strength')
    expect(shown.contentProps).toMatchObject({
      message: 'Strength',
      defaultValue: '0.5',
      placeholder: 'A number'
    })
    const { onConfirm } = shown.contentProps
    assert(typeof onConfirm === 'function')
    onConfirm('0.8')
    useDialogStore().closeDialog({ key: 'global-prompt' })

    expect(await answer).toBe('0.8')
  })

  it('resolves undefined when the user cancels', async () => {
    const answer = uiApi().prompt({ label: 'Strength' })

    await openPrompt()
    useDialogStore().closeDialog({ key: 'global-prompt' })

    expect(await answer).toBeUndefined()
  })

  it.for([
    {
      name: 'no prompt',
      value: 'Strength',
      needs: 'a prompt as a plain object'
    },
    {
      name: 'a misspelt label',
      value: { lable: 'x' },
      needs: 'a prompt of label, value, placeholder only'
    },
    {
      name: 'a prompt that inherits its label',
      value: Object.create({ label: 'x' }),
      needs: 'a prompt as a plain object'
    },
    {
      name: 'an empty label',
      value: { label: '' },
      needs: 'label as a non-empty string'
    },
    {
      name: 'a starting value that is not text',
      value: { label: 'x', value: 1 },
      needs: 'value as a string'
    },
    {
      name: 'a placeholder that is not text',
      value: { label: 'x', placeholder: [] },
      needs: 'placeholder as a string'
    }
  ])('refuses $name, and asks nothing', async ({ value, needs }) => {
    const ui = uiApi()

    expect(() => Reflect.apply(ui.prompt, ui, [value])).toThrow(
      expect.objectContaining({
        message: expect.stringContaining(`ui.prompt needs ${needs}, not `)
      })
    )
    const next = ui.prompt({ label: 'Asked next' })
    expect((await openPrompt()).title).toBe('Asked next')
    useDialogStore().closeDialog({ key: 'global-prompt' })
    await next
  })
})
