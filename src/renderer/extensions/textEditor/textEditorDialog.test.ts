import { useTelemetry } from '@comfyorg/telemetry'
import { fromPartial } from '@total-typescript/shoehorn'
import { createEvent, render, screen, waitFor } from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import {
  afterEach,
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'
import { nextTick, ref } from 'vue'

import GlobalDialog from '@/components/dialog/GlobalDialog.vue'
import { useToast } from '@/components/ui/toast/toastStore'
import { i18n } from '@/i18n'
import { reportError } from '@comfyorg/telemetry/reportError'
import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { showTextEditor } from '@/renderer/extensions/textEditor/textEditorDialog'
import type { WidgetAugmentation } from '@/platform/extensions/widgetAugmentation'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { createNodeLocatorId } from '@comfyorg/graph-model/nodeIdentification'
import type { ComfyExtension } from '@/types/comfy'

import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { TEXT_EDITOR_DIALOG_KEY } from '@/renderer/extensions/textEditor/textEditorDialogKey'
import { useDialogStore } from '@/stores/dialogStore'

const widgetAugmentations = {
  name: 'test.WidgetAugmentations',
  widgetAugmentations: [
    {
      id: 'studio-tags',
      kind: 'text-completion',
      target: {
        nodeType: 'DevToolsNodeWithAugmentedTextarea',
        widgetName: 'prompt'
      },
      suggest: (query: string) =>
        ['studio lighting', 'studio portrait'].filter((tag) =>
          tag.includes(query)
        )
    }
  ]
} satisfies ComfyExtension

const captureCanvasState = vi.fn()
const markModified = vi.fn()
const updateModified = vi.fn()

vi.mock(import('@comfyorg/telemetry/reportError'), () => ({
  reportError: vi.fn()
}))
vi.mock(import('@comfyorg/telemetry'))

const telemetry = vi.mocked(useTelemetry)()
assert.exists(telemetry)

function renderDialogHost() {
  return render(GlobalDialog, { global: { plugins: [i18n] } })
}

function stubNativeInsertText(editor: HTMLTextAreaElement) {
  function insertText(_command: string, _showUI?: boolean, text?: string) {
    editor.setRangeText(
      text ?? '',
      editor.selectionStart,
      editor.selectionEnd,
      'end'
    )
    editor.dispatchEvent(new Event('input', { bubbles: true }))
    return true
  }
  Object.defineProperty(document, 'execCommand', {
    configurable: true,
    value: insertText
  })
  onTestFinished(() => {
    Reflect.deleteProperty(document, 'execCommand')
  })
}

function openEditor(
  overrides: Partial<Parameters<typeof showTextEditor>[0]> = {}
) {
  const onEdit = vi.fn()
  const close = showTextEditor({
    readText: () => 'a portrait',
    widgetLabel: 'text',
    nodeTitle: 'CLIP Text Encode',
    readOnly: () => false,
    onEdit,
    ...overrides
  })
  return { onEdit, close }
}

type TextCompletion = Extract<WidgetAugmentation, { kind: 'text-completion' }>

function openCompletionEditor(
  ...completions: Omit<TextCompletion, 'kind' | 'target'>[]
) {
  const target = { nodeType: 'TestNode', widgetName: 'prompt' }
  const source = ref('')
  useExtensionStore().registerExtension({
    name: 'test.completion',
    widgetAugmentations: completions.map((completion) => ({
      ...completion,
      kind: 'text-completion',
      target
    }))
  })
  renderDialogHost()
  openEditor({
    readText: () => source.value,
    onEdit: (value) => (source.value = value),
    augmentationTarget: target
  })
  return screen.findByRole<HTMLTextAreaElement>('textbox')
}

beforeEach(() => {
  useWorkflowStore().activeWorkflow = fromPartial({
    changeTracker: { captureCanvasState, markModified, updateModified }
  })
})

afterEach(() => {
  useDialogStore().closeDialog({ key: TEXT_EDITOR_DIALOG_KEY })
})

describe('showTextEditor', () => {
  it.for([
    { nodeTitle: 'CLIP Text Encode', title: 'text · CLIP Text Encode' },
    { nodeTitle: undefined, title: 'text' }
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
      'a portrait'.length
    )
    expect(onEdit).not.toHaveBeenCalled()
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

  it('navigates extension suggestions without moving focus before dismissing them', async () => {
    const user = userEvent.setup()
    const source = ref('')
    useExtensionStore().registerExtension(widgetAugmentations)
    renderDialogHost()
    openEditor({
      readText: () => source.value,
      onEdit: (value) => (source.value = value),
      augmentationTarget: {
        nodeType: 'DevToolsNodeWithAugmentedTextarea',
        widgetName: 'prompt'
      }
    })
    const editor = await screen.findByRole('textbox')

    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.queryByLabelText('Import prompt tags')).toBeNull()
    await user.type(editor, 'a portrait, studio')

    expect(
      await screen.findByRole('listbox', { name: 'Prompt suggestions' })
    ).toBeVisible()
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent(
      'studio lighting'
    )
    await user.keyboard('{ArrowDown}')
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent(
      'studio portrait'
    )
    expect(editor).toHaveFocus()
    expect(editor).toHaveAttribute(
      'aria-activedescendant',
      screen.getByRole('option', { selected: true }).id
    )

    await user.keyboard('{Escape}')

    expect(screen.queryByRole('listbox')).toBeNull()
    expect(screen.getByRole('dialog')).toBeVisible()
    expect(editor).toHaveValue('a portrait, studio')
    await user.keyboard('{Escape}')
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })

  it('offers no suggestions when the caret only moves', async () => {
    const user = userEvent.setup()
    const source = ref('a portrait, studio')
    useExtensionStore().registerExtension(widgetAugmentations)
    renderDialogHost()
    openEditor({
      readText: () => source.value,
      onEdit: (value) => (source.value = value),
      augmentationTarget: {
        nodeType: 'DevToolsNodeWithAugmentedTextarea',
        widgetName: 'prompt'
      }
    })
    const editor = await screen.findByRole<HTMLTextAreaElement>('textbox')

    await user.pointer({
      target: editor,
      offset: source.value.length,
      keys: '[MouseLeft]'
    })
    await user.keyboard('{Home}{End}')

    expect(editor.selectionStart).toBe('a portrait, studio'.length)
    expect(screen.queryByRole('listbox')).toBeNull()
    await user.keyboard('{Enter}')
    expect(editor).toHaveValue('a portrait, studio\n')
  })

  it.for([
    {
      nodeType: 'DevToolsNodeWithAugmentedTextarea',
      widgetName: 'prompt',
      expected: ['studio lighting', 'studio portrait']
    },
    {
      nodeType: 'DevToolsNodeWithAugmentedTextarea',
      widgetName: 'notes',
      expected: []
    },
    { nodeType: 'OtherNode', widgetName: 'prompt', expected: [] }
  ])(
    'scopes extension completion to $nodeType widget $widgetName',
    async ({ nodeType, widgetName, expected }) => {
      const user = userEvent.setup()
      const source = ref('')
      useExtensionStore().registerExtension(widgetAugmentations)
      renderDialogHost()
      openEditor({
        readText: () => source.value,
        onEdit: (value) => (source.value = value),
        augmentationTarget: { nodeType, widgetName }
      })
      const editor = await screen.findByRole('textbox')
      await user.type(editor, 'studio')

      expect(
        screen.queryAllByRole('option').map((item) => item.textContent.trim())
      ).toEqual(expected)
      expect(editor).toHaveValue('studio')
      expect(editor).toHaveFocus()
    }
  )

  it('removes extension suggestions when the extension unregisters', async () => {
    const user = userEvent.setup()
    const source = ref('')
    const extensions = useExtensionStore()
    extensions.registerExtension(widgetAugmentations)
    renderDialogHost()
    openEditor({
      readText: () => source.value,
      onEdit: (value) => (source.value = value),
      augmentationTarget: {
        nodeType: 'DevToolsNodeWithAugmentedTextarea',
        widgetName: 'prompt'
      }
    })
    const editor = await screen.findByRole('textbox')
    await user.type(editor, 'studio')
    expect(
      await screen.findByRole('option', { name: 'studio lighting' })
    ).toBeVisible()
    extensions.unregisterExtension(widgetAugmentations.name)
    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    await user.type(editor, ' ')

    expect(screen.queryByRole('listbox')).toBeNull()
    expect(editor).toHaveValue('studio ')
  })

  it('isolates a failed extension provider while retaining other extension suggestions', async () => {
    const user = userEvent.setup()
    const source = ref('')
    const failure = new Error('Provider unavailable')
    useExtensionStore().registerExtension(widgetAugmentations)
    useExtensionStore().registerExtension({
      name: 'test.failingCompletion',
      widgetAugmentations: [
        {
          id: 'failing-tags',
          kind: 'text-completion',
          target: {
            nodeType: 'DevToolsNodeWithAugmentedTextarea',
            widgetName: 'prompt'
          },
          suggest() {
            throw failure
          }
        }
      ]
    })
    renderDialogHost()
    openEditor({
      readText: () => source.value,
      onEdit: (value) => (source.value = value),
      augmentationTarget: {
        nodeType: 'DevToolsNodeWithAugmentedTextarea',
        widgetName: 'prompt'
      }
    })
    const editor = await screen.findByRole('textbox')
    await user.type(editor, 'studio')

    expect(
      await screen.findByRole('option', { name: 'studio lighting' })
    ).toBeVisible()
    expect(editor).toHaveValue('studio')
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
      errorType: 'error_evaluating_widget_augmentation',
      surface: 'platform',
      context: {
        extension: 'test.failingCompletion',
        augmentation: 'failing-tags'
      }
    })
  })

  it('shows the label of a suggestion and inserts its text', async () => {
    const user = userEvent.setup()
    const editor = await openCompletionEditor({
      id: 'tags',
      suggest: () => [{ label: 'blue eyes', insert: 'blue_eyes' }, 'blue hair']
    })
    stubNativeInsertText(editor)

    await user.type(editor, 'a, blue')
    expect(
      screen.getAllByRole('option').map((item) => item.textContent.trim())
    ).toEqual(['blue eyes', 'blue hair'])
    await user.keyboard('{Enter}')

    expect(editor).toHaveValue('a, blue_eyes')
  })

  it.for([
    { typed: 'red,blue', expected: 'red,blue eyes' },
    { typed: 'red;blue', expected: 'red;blue eyes' },
    { typed: 'red{Enter}blue', expected: 'red\nblue eyes' }
  ])(
    'ends the default query at a comma, semicolon or newline: $typed',
    async ({ typed, expected }) => {
      const user = userEvent.setup()
      const editor = await openCompletionEditor({
        id: 'tags',
        suggest: (query) => ['blue eyes'].filter((tag) => tag.startsWith(query))
      })
      stubNativeInsertText(editor)

      await user.type(editor, typed)
      await user.keyboard('{Enter}')

      expect(editor).toHaveValue(expected)
    }
  )

  it('merges identical suggestions from two providers and keeps distinct ones', async () => {
    const user = userEvent.setup()
    const editor = await openCompletionEditor(
      {
        id: 'aliases',
        suggest: () => [
          { label: 'blue hair', insert: 'blue_hair' },
          'blue eyes'
        ]
      },
      { id: 'tags', suggest: () => ['blue eyes', 'blue hair'] }
    )
    stubNativeInsertText(editor)

    await user.type(editor, 'blue')
    expect(
      screen.getAllByRole('option').map((item) => item.textContent.trim())
    ).toEqual(['blue hair', 'blue eyes', 'blue hair'])
    await user.keyboard('{ArrowDown}{ArrowDown}{Enter}')

    expect(editor).toHaveValue('blue hair')
  })

  it('does not offer a suggestion with an empty label or insert', async () => {
    const user = userEvent.setup()
    const editor = await openCompletionEditor({
      id: 'tags',
      suggest: () => [
        { label: 'blue eyes', insert: '' },
        { label: '', insert: 'blue_hair' },
        'blue sky'
      ]
    })

    await user.type(editor, 'blue')

    expect(
      screen.getAllByRole('option').map((item) => item.textContent.trim())
    ).toEqual(['blue sky'])
  })

  it('skips empty suggestions before keeping the first eight', async () => {
    const user = userEvent.setup()
    const editor = await openCompletionEditor({
      id: 'tags',
      suggest: () => [...Array.from({ length: 8 }, () => ''), 'blue sky']
    })

    await user.type(editor, 'blue')

    expect(
      screen.getAllByRole('option').map((item) => item.textContent.trim())
    ).toEqual(['blue sky'])
  })

  it.for([
    {
      reason: 'from each provider before merging them',
      completions: [
        {
          id: 'tags',
          suggest: () => [
            ...Array.from({ length: 8 }, () => 'blue sky'),
            'blue hair'
          ]
        }
      ],
      expected: ['blue sky']
    },
    {
      reason: 'across providers',
      completions: [
        {
          id: 'first',
          suggest: () => ['blue 0', 'blue 1', 'blue 2', 'blue 3']
        },
        {
          id: 'second',
          suggest: () => ['blue 4', 'blue 5', 'blue 6', 'blue 7', 'blue 8']
        }
      ],
      expected: Array.from({ length: 8 }, (_, index) => `blue ${index}`)
    }
  ])(
    'keeps at most eight suggestions $reason',
    async ({ completions, expected }) => {
      const user = userEvent.setup()
      await openCompletionEditor(...completions)

      await user.type(await screen.findByRole('textbox'), 'blue')

      expect(
        screen.getAllByRole('option').map((item) => item.textContent.trim())
      ).toEqual(expected)
    }
  )

  it('reads each suggestion from the provider only once', async () => {
    const user = userEvent.setup()
    function readOnce(value: string) {
      let read = false
      return () => {
        if (read) throw new Error('Suggestion read twice')
        read = true
        return value
      }
    }
    const editor = await openCompletionEditor({
      id: 'tags',
      suggest: () => {
        const label = readOnce('blue sky')
        const insert = readOnce('blue_sky')
        return [
          {
            get label() {
              return label()
            },
            get insert() {
              return insert()
            }
          }
        ]
      }
    })
    stubNativeInsertText(editor)

    await user.type(editor, 'blue')
    expect(
      screen.getAllByRole('option').map((item) => item.textContent.trim())
    ).toEqual(['blue sky'])
    await user.keyboard('{Enter}')

    expect(editor).toHaveValue('blue_sky')
    expect(reportError).not.toHaveBeenCalled()
  })

  it('isolates a provider whose options fail when read', async () => {
    const user = userEvent.setup()
    const failure = new Error('Options unavailable')
    const target = { nodeType: 'TestNode', widgetName: 'prompt' }
    const source = ref('')
    let typing = false
    useExtensionStore().registerExtension({
      name: 'test.completion',
      widgetAugmentations: [
        {
          id: 'failing-options',
          kind: 'text-completion',
          target,
          get delimiters() {
            if (typing) throw failure
            return ','
          },
          suggest: () => ['blue eyes']
        },
        {
          id: 'tags',
          kind: 'text-completion',
          target,
          suggest: () => ['blue hair']
        }
      ]
    })
    renderDialogHost()
    openEditor({
      readText: () => source.value,
      onEdit: (value) => (source.value = value),
      augmentationTarget: target
    })
    const editor = await screen.findByRole('textbox')
    typing = true

    await user.type(editor, 'blue')

    expect(
      screen.getAllByRole('option').map((item) => item.textContent.trim())
    ).toEqual(['blue hair'])
    expect(reportError).toHaveBeenCalledExactlyOnceWith(failure, {
      errorType: 'error_evaluating_widget_augmentation',
      surface: 'platform',
      context: { extension: 'test.completion', augmentation: 'failing-options' }
    })
  })

  it.for([
    {
      reason: 'a malformed ninth suggestion',
      result: [...Array.from({ length: 8 }, (_, index) => `blue ${index}`), 42]
    },
    { reason: 'a suggestion without insert', result: [{ label: 'blue eyes' }] },
    { reason: 'a result that is not an array', result: 'blue eyes' }
  ])('isolates a provider that returns $reason', async ({ result }) => {
    const user = userEvent.setup()
    const malformed = { id: 'malformed', suggest: () => [] }
    Reflect.set(malformed, 'suggest', () => result)
    const editor = await openCompletionEditor(malformed, {
      id: 'tags',
      suggest: () => ['blue hair']
    })

    await user.type(editor, 'blue')

    expect(
      screen.getAllByRole('option').map((item) => item.textContent.trim())
    ).toEqual(['blue hair'])
    expect(reportError).toHaveBeenCalledExactlyOnceWith(expect.any(TypeError), {
      errorType: 'error_evaluating_widget_augmentation',
      surface: 'platform',
      context: { extension: 'test.completion', augmentation: 'malformed' }
    })
  })

  it('passes the widget and the text after the caret to the provider', async () => {
    const user = userEvent.setup()
    const suggest = vi.fn(() => ['blue eyes'])
    const editor = await openCompletionEditor({ id: 'tags', suggest })
    await user.type(editor, ', red hair')

    await user.type(editor, 'blue', {
      initialSelectionStart: 0,
      initialSelectionEnd: 0
    })

    expect(suggest).toHaveBeenLastCalledWith('blue', {
      widget: { nodeType: 'TestNode', widgetName: 'prompt' },
      textAfter: ', red hair'
    })
  })

  it('gives each provider the widget unchanged by another provider', async () => {
    const user = userEvent.setup()
    const widgetNames = new Set<string>()
    const editor = await openCompletionEditor(
      {
        id: 'rename',
        suggest: (_query, { widget }) => {
          widget.widgetName = 'other'
          return []
        }
      },
      {
        id: 'record',
        suggest: (_query, { widget }) => {
          widgetNames.add(widget.widgetName)
          return []
        }
      }
    )

    await user.type(editor, 'blue')

    expect(widgetNames).toEqual(new Set(['prompt']))
  })

  it('ends the query only at the provider delimiters', async () => {
    const user = userEvent.setup()
    const editor = await openCompletionEditor({
      id: 'upper',
      delimiters: '(|',
      suggest: (query) => [query.toUpperCase()]
    })
    stubNativeInsertText(editor)

    await user.type(editor, '(red|a, blue')
    await user.keyboard('{Enter}')

    expect(editor).toHaveValue('(red|A, BLUE')
  })

  it('ends the query after a delimiter outside the Basic Multilingual Plane', async () => {
    const user = userEvent.setup()
    const editor = await openCompletionEditor({
      id: 'tags',
      delimiters: '🔹',
      suggest: (query) => ['blue sky'].filter((tag) => tag.startsWith(query))
    })
    stubNativeInsertText(editor)

    await user.type(editor, 'red🔹blue')
    await user.keyboard('{Enter}')

    expect(editor).toHaveValue('red🔹blue sky')
  })

  it('keeps the same suggestion from providers whose queries start at different places', async () => {
    const user = userEvent.setup()
    const editor = await openCompletionEditor(
      { id: 'phrases', suggest: () => ['sky'] },
      { id: 'words', delimiters: ' ', suggest: () => ['sky'] }
    )

    await user.type(editor, 'a, red sk')

    expect(
      screen.getAllByRole('option').map((item) => item.textContent.trim())
    ).toEqual(['sky', 'sky'])
  })

  it('does not split a character that shares a code unit with a delimiter', async () => {
    const user = userEvent.setup()
    const suggest = vi.fn(() => [])
    const editor = await openCompletionEditor({
      id: 'tags',
      delimiters: '🔹',
      suggest
    })

    await user.type(editor, 'x😀ab')

    expect(suggest).toHaveBeenLastCalledWith('x😀ab', expect.anything())
  })

  it.for([
    { keys: '{Enter}', expected: 'a, red sky' },
    { keys: '{ArrowDown}{Enter}', expected: 'a, red skies' }
  ])(
    'replaces only the query of the provider whose suggestion is accepted: $keys',
    async ({ keys, expected }) => {
      const user = userEvent.setup()
      const editor = await openCompletionEditor(
        { id: 'phrases', suggest: () => ['red sky'] },
        { id: 'words', delimiters: ' ', suggest: () => ['skies'] }
      )
      stubNativeInsertText(editor)

      await user.type(editor, 'a, red sk')
      await user.keyboard(keys)

      expect(editor).toHaveValue(expected)
    }
  )

  it.for([
    { options: { minQueryLength: 1 }, typed: 'b', expected: ['blue eyes'] },
    { options: { minQueryLength: 3 }, typed: 'bl', expected: [] },
    { options: { minQueryLength: 2 }, typed: '😀', expected: [] },
    { options: { minQueryLength: undefined }, typed: 'b', expected: [] },
    {
      options: { minQueryLength: undefined },
      typed: 'bl',
      expected: ['blue eyes']
    }
  ])(
    'offers suggestions once the query reaches minQueryLength: "$typed" with $options',
    async ({ options, typed, expected }) => {
      const user = userEvent.setup()
      const editor = await openCompletionEditor({
        id: 'tags',
        ...options,
        suggest: () => ['blue eyes']
      })

      await user.type(editor, typed)

      expect(
        screen.queryAllByRole('option').map((item) => item.textContent.trim())
      ).toEqual(expected)
    }
  )

  it('asks only providers that open on click when the textarea is clicked', async () => {
    const user = userEvent.setup()
    const editor = await openCompletionEditor(
      {
        id: 'plot',
        openOnClick: true,
        minQueryLength: 0,
        suggest: (query) => (query === '' ? ['<1:v_label>'] : [])
      },
      { id: 'tags', minQueryLength: 1, suggest: () => ['blue eyes'] }
    )
    stubNativeInsertText(editor)

    await user.click(editor)

    expect(
      screen.queryAllByRole('option').map((item) => item.textContent.trim())
    ).toEqual(['<1:v_label>'])
    await user.keyboard('{Enter}')
    expect(editor).toHaveValue('<1:v_label>')
  })

  it('opens no suggestions on a click with a word before the caret', async () => {
    const user = userEvent.setup()
    const source = ref('a portrait, studio')
    useExtensionStore().registerExtension(widgetAugmentations)
    renderDialogHost()
    openEditor({
      readText: () => source.value,
      onEdit: (value) => (source.value = value),
      augmentationTarget: {
        nodeType: 'DevToolsNodeWithAugmentedTextarea',
        widgetName: 'prompt'
      }
    })
    const editor = await screen.findByRole<HTMLTextAreaElement>('textbox')

    await user.pointer({
      target: editor,
      offset: source.value.length,
      keys: '[MouseLeft]'
    })

    expect(editor.selectionStart).toBe(source.value.length)
    expect(screen.queryByRole('listbox')).toBeNull()
    await user.keyboard('{Backspace}')
    expect(screen.queryAllByRole('option')).toHaveLength(2)
  })

  it('asks only providers that open on click while a click-opened list follows the caret', async () => {
    const user = userEvent.setup()
    const source = ref('blue')
    useExtensionStore().registerExtension({
      name: 'test.click-completion',
      widgetAugmentations: [
        {
          id: 'plot',
          kind: 'text-completion',
          target: { nodeType: 'TestNode', widgetName: 'prompt' },
          openOnClick: true,
          minQueryLength: 0,
          suggest: () => ['<1:v_label>']
        },
        {
          id: 'tags',
          kind: 'text-completion',
          target: { nodeType: 'TestNode', widgetName: 'prompt' },
          minQueryLength: 1,
          suggest: () => ['blue eyes']
        }
      ]
    })
    renderDialogHost()
    openEditor({
      readText: () => source.value,
      onEdit: (value) => (source.value = value),
      augmentationTarget: { nodeType: 'TestNode', widgetName: 'prompt' }
    })
    const editor = await screen.findByRole<HTMLTextAreaElement>('textbox')
    const click = { target: editor, offset: 4, keys: '[MouseLeft]' }
    const options = () =>
      screen.queryAllByRole('option').map((item) => item.textContent.trim())

    await user.pointer(click)
    expect(options()).toEqual(['<1:v_label>'])

    await user.pointer(click)
    expect(options()).toEqual(['<1:v_label>'])

    await user.keyboard('{End}')
    expect(options()).toEqual(['<1:v_label>'])
  })

  it('updates a widget hint from live text and removes it when its extension is disabled', async () => {
    const user = userEvent.setup()
    const source = ref('blue')
    const extensions = useExtensionStore()
    extensions.captureCoreExtensions()
    extensions.registerExtension({
      name: 'test.hint',
      widgetAugmentations: [
        {
          id: 'length',
          kind: 'hint',
          target: { nodeType: 'TestNode', widgetName: 'prompt' },
          text: (value) => `Length: ${value.length}`
        }
      ]
    })
    renderDialogHost()
    openEditor({
      readText: () => source.value,
      onEdit: (value) => (source.value = value),
      augmentationTarget: { nodeType: 'TestNode', widgetName: 'prompt' }
    })
    const editor = await screen.findByRole('textbox')
    expect(await screen.findByText('Length: 4')).toBeVisible()
    await user.clear(editor)
    await user.type(editor, 'blue sky')
    expect(await screen.findByText('Length: 8')).toBeVisible()

    extensions.loadDisabledExtensionNames(['test.hint'])

    await waitFor(() => expect(screen.queryByText('Length: 8')).toBeNull())
    expect(editor).toHaveValue('blue sky')
  })

  it('applies a text action for its widget through live editing and locks it when read-only', async () => {
    const user = userEvent.setup()
    const source = ref('blue_eyes, soft_focus')
    const readOnly = ref(false)
    const transform = vi.fn((value: string) => value.replaceAll('_', ' '))
    const widget = {
      nodeType: 'TestNode',
      widgetName: 'prompt',
      nodeLocator: createNodeLocatorId(
        'a1b2c3d4-e5f6-7890-abcd-ef1234567890',
        toNodeId(5)
      )
    }
    useExtensionStore().registerExtension({
      name: 'test.action',
      widgetAugmentations: [
        {
          id: 'normalize',
          kind: 'text-action',
          target: { nodeType: 'TestNode', widgetName: 'prompt' },
          label: 'Normalize tags',
          transform
        }
      ]
    })
    renderDialogHost()
    openEditor({
      readText: () => source.value,
      readOnly: () => readOnly.value,
      onEdit: (value) => (source.value = value),
      augmentationTarget: widget
    })
    const editor = await screen.findByRole<HTMLTextAreaElement>('textbox')
    stubNativeInsertText(editor)
    await user.click(screen.getByRole('button', { name: 'Normalize tags' }))

    expect(transform).toHaveBeenCalledExactlyOnceWith('blue_eyes, soft_focus', {
      widget
    })
    expect(source.value).toBe('blue eyes, soft focus')
    expect(editor).toHaveValue('blue eyes, soft focus')
    expect(editor).toHaveFocus()
    expect(markModified).toHaveBeenCalledOnce()
    readOnly.value = true
    await waitFor(() =>
      expect(
        screen.getByRole('button', { name: 'Normalize tags' })
      ).toBeDisabled()
    )
  })

  it.for([
    {
      maxlength: 5,
      message:
        'The new text is longer than this field allows. Your text is unchanged.'
    },
    {
      maxlength: 100,
      message:
        'The text could not be updated. Your text is unchanged; edit it manually instead.'
    }
  ])(
    'explains a refused text action with maxlength $maxlength',
    async ({ maxlength, message }) => {
      const user = userEvent.setup()
      useExtensionStore().registerExtension({
        name: 'test.expandingAction',
        widgetAugmentations: [
          {
            id: 'expand',
            kind: 'text-action',
            target: { nodeType: 'TestNode', widgetName: 'prompt' },
            label: 'Expand tag',
            transform: () => 'blue eyes'
          }
        ]
      })
      renderDialogHost()
      const { onEdit } = openEditor({
        readText: () => 'blue',
        textareaAttributes: () => ({ maxlength }),
        augmentationTarget: { nodeType: 'TestNode', widgetName: 'prompt' }
      })
      const editor = await screen.findByRole('textbox')

      await user.click(screen.getByRole('button', { name: 'Expand tag' }))

      expect(editor).toHaveValue('blue')
      expect(onEdit).not.toHaveBeenCalled()
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({
          kind: 'warning',
          title: message
        })
      )
    }
  )

  it('removes suggestions when the editor becomes read-only', async () => {
    const user = userEvent.setup()
    const source = ref('')
    const readOnly = ref(false)
    useExtensionStore().registerExtension(widgetAugmentations)
    renderDialogHost()
    openEditor({
      readText: () => source.value,
      onEdit: (value) => (source.value = value),
      readOnly: () => readOnly.value,
      augmentationTarget: {
        nodeType: 'DevToolsNodeWithAugmentedTextarea',
        widgetName: 'prompt'
      }
    })
    const editor = await screen.findByRole('textbox')
    await user.type(editor, 'studio')
    expect(await screen.findByRole('listbox')).toBeVisible()

    readOnly.value = true

    await waitFor(() => expect(screen.queryByRole('listbox')).toBeNull())
    expect(editor).toHaveValue('studio')
  })

  it('suspends suggestions during composition and resumes after committed input', async () => {
    const user = userEvent.setup()
    const source = ref('')
    useExtensionStore().registerExtension(widgetAugmentations)
    renderDialogHost()
    openEditor({
      readText: () => source.value,
      onEdit: (value) => (source.value = value),
      augmentationTarget: {
        nodeType: 'DevToolsNodeWithAugmentedTextarea',
        widgetName: 'prompt'
      }
    })
    const editor = await screen.findByRole('textbox')
    await user.type(editor, 'studio')
    expect(await screen.findByRole('listbox')).toBeVisible()

    editor.dispatchEvent(createEvent.compositionStart(editor))
    await nextTick()
    expect(screen.queryByRole('listbox')).toBeNull()
    editor.dispatchEvent(
      createEvent.keyDown(editor, { key: 'Enter', isComposing: true })
    )
    expect(editor).toHaveValue('studio')
    editor.dispatchEvent(createEvent.compositionEnd(editor))

    expect(
      await screen.findByRole('option', { name: 'studio lighting' })
    ).toBeVisible()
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
      editor.selectionDirection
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
    { browser: 'Safari', event: { keyCode: 229 } }
  ])(
    'stays open when Escape cancels an IME composition in $browser',
    async ({ event }) => {
      renderDialogHost()
      openEditor()
      const editor = await screen.findByRole('textbox')

      editor.dispatchEvent(
        createEvent.keyDown(editor, { key: 'Escape', ...event })
      )
      await nextTick()

      expect(screen.getByRole('dialog')).toBeVisible()
    }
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
        placeholder: 'Describe the scene'
      })
    })
    const editor = await screen.findByRole('textbox')
    expect(editor).toHaveAttribute('placeholder', 'Describe the scene')

    maxlength.value = 4

    await waitFor(() => expect(editor).toHaveAttribute('maxlength', '4'))
  })

  it.for([
    { trigger: undefined, reported: 'expand_button' },
    { trigger: 'focus_view' as const, reported: 'focus_view' }
  ])(
    'reports opening from $reported and closing with the edit count',
    async ({ trigger, reported }) => {
      const user = userEvent.setup()
      renderDialogHost()
      openEditor({ trigger })

      expect(telemetry.trackPromptEditorOpened).toHaveBeenLastCalledWith({
        surface: 'dialog',
        trigger: reported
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
          node_switch_count: 0
        })
      )
    }
  )

  it('ends the session once when the page hides with the editor open', async () => {
    renderDialogHost()
    const editor = openEditor()
    await screen.findByRole('textbox')

    window.dispatchEvent(new Event('pagehide'))
    editor.close()

    await waitFor(() =>
      expect(screen.queryByRole('dialog')).not.toBeInTheDocument()
    )
    expect(telemetry.trackPromptEditorClosed).toHaveBeenCalledOnce()
    expect(telemetry.trackPromptEditorClosed).toHaveBeenCalledWith(
      expect.objectContaining({ end_reason: 'pagehide' })
    )
  })

  describe('with an arm served', () => {
    afterEach(() => {
      useRemoteConfigStore().invalidate()
    })

    it.for([
      { served: 'control', trigger: 'expand_button', attributed: true },
      { served: 'panel', trigger: 'expand_button', attributed: false },
      { served: 'panel', trigger: 'focus_view', attributed: true }
    ] as const)(
      'attributes a $trigger session to the $served arm: $attributed',
      ({ served, trigger, attributed }) => {
        useRemoteConfigStore().acceptConfig(
          { 'prompt-editor-surface': served },
          true
        )
        renderDialogHost()

        openEditor({ trigger })

        expect(telemetry.trackPromptEditorOpened).toHaveBeenCalledWith({
          surface: 'dialog',
          trigger,
          ...(attributed && { '$feature/prompt-editor-surface': served })
        })
      }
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
