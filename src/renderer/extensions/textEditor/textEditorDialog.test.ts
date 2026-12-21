import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import { createEvent, render, screen, waitFor } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick, ref } from 'vue'

import GlobalDialog from '@/components/dialog/GlobalDialog.vue'
import { i18n } from '@/i18n'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { showTextEditor } from '@/renderer/extensions/textEditor/textEditorDialog'
import { TEXT_EDITOR_DIALOG_KEY } from '@/renderer/extensions/textEditor/textEditorDialogKey'
import { useDialogStore } from '@/stores/dialogStore'

const captureCanvasState = vi.fn()
const markModified = vi.fn()
const updateModified = vi.fn()

vi.mock(import('@comfyorg/telemetry'))

const telemetry = vi.mocked(useTelemetry)()
assert.exists(telemetry)

function renderDialogHost() {
  return render(GlobalDialog, { global: { plugins: [i18n] } })
}

function openEditor(
  overrides: Partial<Parameters<typeof showTextEditor>[0]> = {},
) {
  const onEdit = vi.fn()
  const close = showTextEditor({
    readText: () => 'a portrait',
    widgetLabel: 'text',
    nodeTitle: 'CLIP Text Encode',
    readOnly: () => false,
    onEdit,
    ...overrides,
  })
  return { onEdit, close }
}

beforeEach(() => {
  useWorkflowStore().activeWorkflow = fromPartial({
    changeTracker: { captureCanvasState, markModified, updateModified },
  })
})

afterEach(() => {
  useDialogStore().closeDialog({ key: TEXT_EDITOR_DIALOG_KEY })
})

describe('showTextEditor', () => {
  it.for([
    { nodeTitle: 'CLIP Text Encode', title: 'text · CLIP Text Encode' },
    { nodeTitle: undefined, title: 'text' },
  ])('titles the dialog "$title"', async ({ nodeTitle, title }) => {
    renderDialogHost()
    openEditor({ nodeTitle })

    expect(await screen.findByRole('dialog', { name: title })).toBeVisible()
  })

  it('focuses the editor with the caret at the start of the text', async () => {
    renderDialogHost()
    openEditor()

    const editor = await screen.findByRole<HTMLTextAreaElement>('textbox')
    await waitFor(() => expect(editor).toHaveFocus())
    expect([editor.selectionStart, editor.selectionEnd]).toEqual([0, 0])
  })

  it('passes every keystroke to onEdit exactly as typed', async () => {
    const user = userEvent.setup()
    renderDialogHost()
    const { onEdit } = openEditor({ readText: () => '' })

    await user.type(await screen.findByRole('textbox'), ' {{red|blue} ')

    expect(onEdit).toHaveBeenCalledTimes(' {red|blue} '.length)
    expect(onEdit).toHaveBeenLastCalledWith(' {red|blue} ')
  })

  it('opens read-only with the text still selectable', async () => {
    const user = userEvent.setup()
    renderDialogHost()
    const { onEdit } = openEditor({ readOnly: () => true })

    const editor = await screen.findByRole<HTMLTextAreaElement>('textbox')
    await user.type(editor, 'more')
    editor.select()

    expect(editor).toHaveAttribute('readonly')
    expect(editor).toHaveValue('a portrait')
    expect(editor.selectionEnd - editor.selectionStart).toBe(
      'a portrait'.length,
    )
    expect(onEdit).not.toHaveBeenCalled()
  })

  it('calls onClose once when the dialog closes', async () => {
    const user = userEvent.setup()
    const onClose = vi.fn()
    renderDialogHost()
    openEditor({ onClose })

    await user.type(await screen.findByRole('textbox'), 'x')
    expect(onClose).not.toHaveBeenCalled()
    await user.keyboard('{Escape}')

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(onClose).toHaveBeenCalledOnce()
  })

  it('records one undo step when closed after typing', async () => {
    const user = userEvent.setup()
    renderDialogHost()
    openEditor()

    await user.type(await screen.findByRole('textbox'), 'xxx')
    await user.keyboard('{Escape}')

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(captureCanvasState).toHaveBeenCalledOnce()
    expect(updateModified).toHaveBeenCalledOnce()
  })

  it('marks the workflow modified while typing without recording undo history', async () => {
    const user = userEvent.setup()
    renderDialogHost()
    openEditor()

    await user.type(await screen.findByRole('textbox'), 'xxx')

    expect(markModified).toHaveBeenCalledTimes(3)
    expect(captureCanvasState).not.toHaveBeenCalled()
  })

  it('records no undo step when closed without typing', async () => {
    const user = userEvent.setup()
    renderDialogHost()
    openEditor()

    await screen.findByRole('textbox')
    await user.keyboard('{Escape}')

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
    expect(captureCanvasState).not.toHaveBeenCalled()
  })

  it('locks the editor when the widget becomes read-only while it is open', async () => {
    const readOnly = ref(false)
    renderDialogHost()
    openEditor({ readOnly: () => readOnly.value })
    const editor = await screen.findByRole('textbox')

    readOnly.value = true

    await waitFor(() => expect(editor).toHaveAttribute('readonly'))
  })

  it('keeps the selection and its direction when the text changes elsewhere', async () => {
    const source = ref('a portrait at dusk')
    renderDialogHost()
    openEditor({ readText: () => source.value })
    const editor = await screen.findByRole<HTMLTextAreaElement>('textbox')
    editor.setSelectionRange(2, 10, 'backward')

    source.value = 'a portrait at dawn'

    await waitFor(() => expect(editor).toHaveValue('a portrait at dawn'))
    expect([
      editor.selectionStart,
      editor.selectionEnd,
      editor.selectionDirection,
    ]).toEqual([2, 10, 'backward'])
  })

  it('collapses the selection when the text before its end changes elsewhere', async () => {
    const source = ref('a portrait at dusk')
    renderDialogHost()
    openEditor({ readText: () => source.value })
    const editor = await screen.findByRole<HTMLTextAreaElement>('textbox')
    editor.setSelectionRange(2, 10)

    source.value = 'a landscape at dusk'

    await waitFor(() => expect(editor).toHaveValue('a landscape at dusk'))
    expect([editor.selectionStart, editor.selectionEnd]).toEqual([2, 2])
  })

  it.for([
    { browser: 'Chromium and Firefox', event: { isComposing: true } },
    { browser: 'Safari', event: { keyCode: 229 } },
  ])(
    'stays open when Escape cancels an IME composition in $browser',
    async ({ event }) => {
      renderDialogHost()
      openEditor()
      const editor = await screen.findByRole('textbox')

      editor.dispatchEvent(
        createEvent.keyDown(editor, { key: 'Escape', ...event }),
      )
      await nextTick()

      expect(screen.getByRole('dialog')).toBeVisible()
    },
  )

  it('keeps the text and caret of an IME composition when the text changes elsewhere', async () => {
    const source = ref('a portrait')
    renderDialogHost()
    const { onEdit } = openEditor({ readText: () => source.value })
    const editor = await screen.findByRole<HTMLTextAreaElement>('textbox')
    const composed = 'a portrait仮'

    editor.dispatchEvent(createEvent.compositionStart(editor))
    editor.value = composed
    source.value = 'a cat'
    await nextTick()
    await nextTick()
    const caret = editor.selectionStart
    editor.dispatchEvent(createEvent.compositionEnd(editor))

    expect(caret).toBe(composed.length)
    expect(onEdit).toHaveBeenLastCalledWith(composed)
  })

  it('keeps the textarea attributes in step with the widget while it is open', async () => {
    const maxlength = ref(12)
    renderDialogHost()
    openEditor({
      textareaAttributes: () => ({
        maxlength: maxlength.value,
        placeholder: 'Describe the scene',
      }),
    })
    const editor = await screen.findByRole('textbox')
    expect(editor).toHaveAttribute('placeholder', 'Describe the scene')

    maxlength.value = 4

    await waitFor(() => expect(editor).toHaveAttribute('maxlength', '4'))
  })

  it.for([
    { trigger: undefined, reported: 'expand_button' },
    { trigger: 'focus_view' as const, reported: 'focus_view' },
  ])(
    'reports opening from $reported and closing with the edit count',
    async ({ trigger, reported }) => {
      const user = userEvent.setup()
      renderDialogHost()
      openEditor({ trigger })

      expect(telemetry.trackPromptEditorOpened).toHaveBeenLastCalledWith({
        surface: 'dialog',
        trigger: reported,
      })

      await user.type(await screen.findByRole('textbox'), 'abc')
      await user.keyboard('{Escape}')

      await waitFor(() =>
        expect(telemetry.trackPromptEditorClosed).toHaveBeenLastCalledWith({
          surface: 'dialog',
          trigger: reported,
          end_reason: 'close',
          duration_ms: expect.any(Number),
          input_count: 3,
          node_switch_count: 0,
        }),
      )
    },
  )

  it('ends the session once when the page hides with the editor open', async () => {
    renderDialogHost()
    const editor = openEditor()
    await screen.findByRole('textbox')

    window.dispatchEvent(new Event('pagehide'))
    editor.close()

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument(),
    )
    expect(telemetry.trackPromptEditorClosed).toHaveBeenCalledOnce()
    expect(telemetry.trackPromptEditorClosed).toHaveBeenCalledWith(
      expect.objectContaining({ end_reason: 'pagehide' }),
    )
  })

  describe('with an arm served', () => {
    afterEach(() => {
      useRemoteConfigStore().invalidate()
    })

    it.for([
      { served: 'control', trigger: 'expand_button', attributed: true },
      { served: 'panel', trigger: 'expand_button', attributed: false },
      { served: 'panel', trigger: 'focus_view', attributed: true },
    ] as const)(
      'attributes a $trigger session to the $served arm: $attributed',
      ({ served, trigger, attributed }) => {
        useRemoteConfigStore().acceptConfig(
          { 'prompt-editor-surface': served },
          true,
        )
        renderDialogHost()

        openEditor({ trigger })

        expect(telemetry.trackPromptEditorOpened).toHaveBeenCalledWith({
          surface: 'dialog',
          trigger,
          ...(attributed && { '$feature/prompt-editor-surface': served }),
        })
      },
    )
  })

  it('closes the dialog it opened, and not one opened after it', async () => {
    renderDialogHost()
    const first = openEditor({ widgetLabel: 'first', nodeTitle: undefined })
    first.close()
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())

    openEditor({ widgetLabel: 'second', nodeTitle: undefined })
    first.close()

    expect(await screen.findByRole('dialog', { name: 'second' })).toBeVisible()
  })
})
