import userEvent from '@testing-library/user-event'
import { render, screen } from '@testing-library/vue'
import { describe, expect, it, vi } from 'vitest'
import { defineComponent, h, nextTick } from 'vue'
import { createI18n } from 'vue-i18n'

import TopBarHeader from '@/renderer/extensions/maskEditor/components/dialog/TopBarHeader.vue'
import { useMaskEditor } from '@/renderer/extensions/maskEditor/composables/useMaskEditor'
import type { useMaskEditorSaver } from '@/renderer/extensions/maskEditor/composables/useMaskEditorSaver'
import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useDialogStore } from '@/stores/dialogStore'
import { useMaskEditorStore } from '@comfyorg/mask-editor/maskEditorStore'

const mockSaver = vi.hoisted(() => ({
  save: vi.fn<ReturnType<typeof useMaskEditorSaver>['save']>(
    async () => 'saved'
  )
}))

vi.mock(
  import('@/renderer/extensions/maskEditor/composables/useMaskEditorSaver'),
  () => ({ useMaskEditorSaver: () => mockSaver })
)

const i18n = createI18n({
  legacy: false,
  locale: 'en',
  messages: {
    en: {
      g: { save: 'Save', saving: 'Saving', cancel: 'Cancel' },
      maskEditor: {
        title: 'Mask Editor',
        invert: 'Invert',
        clear: 'Clear',
        undo: 'Undo',
        redo: 'Redo',
        rotateLeft: 'Rotate Left',
        rotateRight: 'Rotate Right',
        mirrorHorizontal: 'Mirror Horizontal',
        mirrorVertical: 'Mirror Vertical'
      }
    }
  }
})

const renderHeader = (
  props: Partial<{ signal: AbortSignal; closeSession: () => void }> = {}
) =>
  render(TopBarHeader, {
    props: {
      signal: props.signal ?? new AbortController().signal,
      closeSession:
        props.closeSession ??
        (() => useDialogStore().closeDialog({ key: 'global-mask-editor' }))
    },
    global: { plugins: [i18n] }
  })

describe('TopBarHeader', () => {
  it('hides the brush, saves, and closes the dialog on success', async () => {
    const user = userEvent.setup()
    renderHeader()
    const store = useMaskEditorStore()
    store.brushVisible = true

    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(store.brushVisible).toBe(false)
    expect(mockSaver.save).toHaveBeenCalledTimes(1)
    expect(useDialogStore().closeDialog).toHaveBeenCalledTimes(1)
  })

  it('starts a fresh header when a saving dialog is replaced before the render flush', async () => {
    let finishSave = () => {}
    mockSaver.save.mockImplementationOnce(
      () =>
        new Promise((resolve) => {
          finishSave = () => resolve('saved')
        })
    )
    const dialogs = useDialogStore()
    render(
      defineComponent(
        () => () =>
          h(
            'div',
            dialogs.dialogStack.map((dialog) =>
              h('div', { key: dialog.key }, [
                dialog.headerComponent
                  ? h(dialog.headerComponent, dialog.headerProps)
                  : null
              ])
            )
          )
      ),
      { global: { plugins: [i18n] } }
    )
    const node = new LGraphNode('Mask editor test')
    node.imgs = [new Image()]
    const editor = useMaskEditor()
    editor.openMaskEditor(node)
    const user = userEvent.setup()
    await user.click(await screen.findByRole('button', { name: 'Save' }))
    expect(screen.getByRole('button', { name: 'Saving' })).toBeDisabled()
    dialogs.closeDialog({ key: 'global-mask-editor' })
    editor.openMaskEditor(node)
    expect(await screen.findByRole('button', { name: 'Save' })).toBeEnabled()
    finishSave()
    await nextTick()
    expect(dialogs.dialogStack).toHaveLength(1)
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('shows Saving and disables Save until the host save finishes', async () => {
    let resolve = () => {}
    const promise = new Promise<'saved'>((finish) => {
      resolve = () => finish('saved')
    })
    mockSaver.save.mockReturnValueOnce(promise)
    const user = userEvent.setup()
    renderHeader()

    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(screen.getByRole('button', { name: 'Saving' })).toBeDisabled()
    expect(useDialogStore().closeDialog).not.toHaveBeenCalled()

    resolve()
    await promise
    await vi.waitFor(() => {
      expect(useDialogStore().closeDialog).toHaveBeenCalledTimes(1)
    })
  })

  it('restores the brush and Save button without closing on save failure', async () => {
    mockSaver.save.mockRejectedValueOnce(new Error('save failed'))
    const user = userEvent.setup()
    renderHeader()

    await user.click(screen.getByRole('button', { name: 'Save' }))

    expect(useMaskEditorStore().brushVisible).toBe(true)
    expect(console.error).toHaveBeenCalledWith(
      '[TopBarHeader] Save failed:',
      expect.any(Error)
    )
    expect(useDialogStore().closeDialog).not.toHaveBeenCalled()
    expect(screen.getByRole('button', { name: 'Save' })).toBeEnabled()
  })

  it('closes the global mask editor on Cancel', async () => {
    const user = userEvent.setup()
    renderHeader()

    await user.click(screen.getByRole('button', { name: 'Cancel' }))

    expect(useDialogStore().closeDialog).toHaveBeenCalledWith({
      key: 'global-mask-editor'
    })
  })
})
