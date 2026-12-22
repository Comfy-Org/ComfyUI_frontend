import {
  fireEvent,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/vue'
import userEvent from '@testing-library/user-event'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import GlobalDialog from '@/components/dialog/GlobalDialog.vue'
import { i18n } from '@/i18n'
import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useRemoteConfigStore } from '@/platform/remoteConfig/remoteConfigStore'
import { app } from '@/scripts/app'
import { useTelemetry } from '@comfyorg/telemetry'
import {
  createTestRootGraph,
  setupComplexPromotionFixture,
} from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useCanvasStore } from '@/renderer/core/canvas/canvasStore'
import { usePromptEditorExperimentStore } from '@/renderer/extensions/textEditor/promptEditorExperimentStore'
import { usePromptPanelStore } from '@/renderer/extensions/textEditor/promptPanelStore'
import { HideLayoutFieldKey } from '@/types/widgetTypes'
import { widgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { IWidgetOptions } from '@comfyorg/graph-model/widgets'

import WidgetTextarea from './WidgetTextarea.vue'
import { TEST_WIDGET_GRAPH_ID, registerTestWidget } from './widgetTestUtils'

vi.mock(import('@/scripts/app'))

const mockCopyToClipboard = vi.hoisted(() => vi.fn())
const mockIsNodeOptionsOpen = vi.hoisted(() => vi.fn(() => false))

vi.mock(import('@comfyorg/telemetry'))

const telemetry = vi.mocked(useTelemetry)()
assert.exists(telemetry)

vi.mock(import('@/composables/useCopyToClipboard'), () => ({
  useCopyToClipboard: vi.fn(() => ({
    copyToClipboard: mockCopyToClipboard,
  })),
}))

vi.mock(
  import('@/renderer/extensions/graphContextMenu/useMoreOptionsMenu'),
  () => ({
    isNodeOptionsOpen: mockIsNodeOptionsOpen,
  }),
)

function createTextareaWidget(
  value: string = 'default text',
  options: IWidgetOptions = {},
) {
  return registerTestWidget({ value, name: 'test_textarea', options })
}

function renderComponent(
  widgetId: WidgetId,
  modelValue: string | number | null,
  placeholder?: string,
  onUpdateModelValue?: (...args: unknown[]) => void,
) {
  return render(WidgetTextarea, {
    props: {
      widgetId,
      modelValue,
      placeholder,
      ...(onUpdateModelValue
        ? { 'onUpdate:modelValue': onUpdateModelValue }
        : {}),
    },
    global: {
      plugins: [i18n],
      mocks: {
        $t: (msg: string) => msg,
      },
    },
  })
}

async function setTextareaValueAndTrigger(
  value: string,
  trigger: 'blur' | 'input' = 'blur',
) {
  const textarea = screen.getByRole('textbox')
  await fireEvent.update(textarea, value)
  if (trigger === 'blur') {
    await fireEvent.blur(textarea)
  } else {
    // oxlint-disable-next-line testing-library/prefer-user-event
    await fireEvent.input(textarea)
  }
  return textarea
}

describe('WidgetTextarea Value Binding', () => {
  describe('Vue Event Emission', () => {
    it('emits Vue event when textarea value changes on blur', async () => {
      const widget = createTextareaWidget('hello')
      const onUpdateModelValue = vi.fn()
      renderComponent(widget, 'hello', undefined, onUpdateModelValue)

      await setTextareaValueAndTrigger('world', 'blur')

      expect(onUpdateModelValue).toHaveBeenCalledWith('world')
    })

    it('emits Vue event when textarea value changes on input', async () => {
      const widget = createTextareaWidget('initial')
      const onUpdateModelValue = vi.fn()
      renderComponent(widget, 'initial', undefined, onUpdateModelValue)

      await setTextareaValueAndTrigger('new content', 'input')

      expect(onUpdateModelValue).toHaveBeenCalledWith('new content')
    })

    it('handles empty string values', async () => {
      const widget = createTextareaWidget('something')
      const onUpdateModelValue = vi.fn()
      renderComponent(widget, 'something', undefined, onUpdateModelValue)

      await setTextareaValueAndTrigger('')

      expect(onUpdateModelValue).toHaveBeenCalledWith('')
    })

    it('handles multiline text correctly', async () => {
      const widget = createTextareaWidget('single line')
      const onUpdateModelValue = vi.fn()
      renderComponent(widget, 'single line', undefined, onUpdateModelValue)

      const multilineText = 'Line 1\nLine 2\nLine 3'
      await setTextareaValueAndTrigger(multilineText)

      expect(onUpdateModelValue).toHaveBeenCalledWith(multilineText)
    })

    it('handles special characters correctly', async () => {
      const widget = createTextareaWidget('normal')
      const onUpdateModelValue = vi.fn()
      renderComponent(widget, 'normal', undefined, onUpdateModelValue)

      const specialText = 'special @#$%^&*()[]{}|\\:";\'<>?,./'
      await setTextareaValueAndTrigger(specialText)

      expect(onUpdateModelValue).toHaveBeenCalledWith(specialText)
    })
  })

  describe('User Interactions', () => {
    it('emits update:modelValue on blur', async () => {
      const widget = createTextareaWidget('original')
      const onUpdateModelValue = vi.fn()
      renderComponent(widget, 'original', undefined, onUpdateModelValue)

      await setTextareaValueAndTrigger('updated')

      expect(onUpdateModelValue).toHaveBeenCalledWith('updated')
    })

    it('emits update:modelValue on input', async () => {
      const widget = createTextareaWidget('start')
      const onUpdateModelValue = vi.fn()
      renderComponent(widget, 'start', undefined, onUpdateModelValue)

      await setTextareaValueAndTrigger('finish', 'input')

      expect(onUpdateModelValue).toHaveBeenCalledWith('finish')
    })
  })

  describe('Component Rendering', () => {
    it('renders textarea component', () => {
      const widget = createTextareaWidget('test value')
      renderComponent(widget, 'test value')

      expect(screen.getByRole('textbox')).toBeInTheDocument()
    })

    it('displays initial value in textarea', () => {
      const widget = createTextareaWidget('initial content')
      renderComponent(widget, 'initial content')

      const textarea = screen.getByRole<HTMLTextAreaElement>('textbox')
      expect(textarea.value).toBe('initial content')
    })

    it('uses widget name as placeholder when no placeholder provided', () => {
      const widget = createTextareaWidget('test')
      const { container } = renderComponent(widget, 'test')

      // oxlint-disable-next-line testing-library/no-container, testing-library/no-node-access
      const textareaLabel = container.querySelector('label')
      expect(textareaLabel?.textContent).toBe('test_textarea')
    })

    it('uses provided placeholder when specified', () => {
      const widget = createTextareaWidget('test')
      renderComponent(widget, 'test', 'Custom placeholder')

      const textarea = screen.getByRole('textbox')
      expect(textarea.getAttribute('placeholder')).toBe('Custom placeholder')
    })
  })
  describe('Copy Button Behavior', () => {
    it.for([
      { state: 'editable', options: {} },
      { state: 'read-only', options: { read_only: true } },
    ])('copies the text from the rail when $state', async ({ options }) => {
      renderComponent(createTextareaWidget('test value', options), 'test value')

      const actions = screen.getByRole('group', { name: 'g.actions' })
      await userEvent.click(
        within(actions).getByRole('button', { name: 'g.copyToClipboard' }),
      )

      expect(mockCopyToClipboard).toHaveBeenLastCalledWith('test value', {
        toastOnSuccess: false,
      })
    })

    it('marks the button as copied for two seconds instead of showing a toast', async () => {
      mockCopyToClipboard.mockResolvedValue(true)
      const user = userEvent.setup({ advanceTimers: vi.advanceTimersByTime })
      renderComponent(createTextareaWidget('test value'), 'test value')

      await user.click(
        screen.getByRole('button', { name: 'g.copyToClipboard' }),
      )
      await vi.advanceTimersByTimeAsync(0)

      expect(screen.getByRole('button', { name: 'g.copied' })).toBeVisible()

      await vi.advanceTimersByTimeAsync(2000)

      expect(
        screen.getByRole('button', { name: 'g.copyToClipboard' }),
      ).toBeVisible()
    })

    it('keeps the copy label when copying fails', async () => {
      mockCopyToClipboard.mockResolvedValue(false)
      renderComponent(createTextareaWidget('test value'), 'test value')

      await userEvent.click(
        screen.getByRole('button', { name: 'g.copyToClipboard' }),
      )

      expect(mockCopyToClipboard).toHaveBeenCalled()
      expect(
        screen.queryByRole('button', { name: 'g.copied' }),
      ).not.toBeInTheDocument()
    })
  })

  describe('Character count', () => {
    it.for([
      { value: '', count: '0 chars' },
      { value: 'a', count: '1 char' },
      { value: 'a'.repeat(6644), count: '6,644 chars' },
    ])('shows "$count" in the rail', ({ value, count }) => {
      renderComponent(createTextareaWidget(value), value)

      const actions = screen.getByRole('group', { name: 'g.actions' })
      expect(within(actions).getByText(count)).toBeInTheDocument()
    })

    it('treats a null value as empty text', () => {
      renderComponent(createTextareaWidget(''), null)

      expect(screen.getByRole('textbox')).toHaveValue('')
      const actions = screen.getByRole('group', { name: 'g.actions' })
      expect(within(actions).getByText('0 chars')).toBeInTheDocument()
    })

    it('shows and counts a number value as text', () => {
      renderComponent(createTextareaWidget(''), 1024)

      expect(screen.getByRole('textbox')).toHaveValue('1024')
      const actions = screen.getByRole('group', { name: 'g.actions' })
      expect(within(actions).getByText('4 chars')).toBeInTheDocument()
    })

    it('counts the text as it is typed', async () => {
      const { rerender } = renderComponent(
        createTextareaWidget('abc'),
        'abc',
        undefined,
        (value) => rerender({ modelValue: value }),
      )

      await userEvent.type(screen.getByRole('textbox'), 'de')

      expect(screen.getByText('5 chars')).toBeInTheDocument()
    })
  })

  describe('Locked Field Hover Styling', () => {
    const HOVER_CLASS = 'hover:bg-muted'

    it('omits the generic hover background class from the wrapper when read-only', () => {
      const widget = createTextareaWidget('locked value', {
        read_only: true,
      })
      const { container } = renderComponent(widget, 'locked value')

      // oxlint-disable-next-line testing-library/no-node-access
      const wrapper = container.firstElementChild
      expect(wrapper?.className).not.toContain(HOVER_CLASS)
    })

    it('omits the generic hover background class from the wrapper when disabled', () => {
      const widget = createTextareaWidget('linked value', { disabled: true })
      const { container } = renderComponent(widget, 'linked value')

      // oxlint-disable-next-line testing-library/no-node-access
      const wrapper = container.firstElementChild
      expect(wrapper?.className).not.toContain(HOVER_CLASS)
    })
  })

  describe('Edge Cases', () => {
    it('handles very long text', async () => {
      const widget = createTextareaWidget('short')
      const onUpdateModelValue = vi.fn()
      renderComponent(widget, 'short', undefined, onUpdateModelValue)

      const longText = 'a'.repeat(10000)
      await setTextareaValueAndTrigger(longText)

      expect(onUpdateModelValue).toHaveBeenCalledWith(longText)
    })

    it('handles unicode characters', async () => {
      const widget = createTextareaWidget('ascii')
      const onUpdateModelValue = vi.fn()
      renderComponent(widget, 'ascii', undefined, onUpdateModelValue)

      const unicodeText = '🎨 Unicode: αβγ 中文 العربية 🚀'
      await setTextareaValueAndTrigger(unicodeText)

      expect(onUpdateModelValue).toHaveBeenCalledWith(unicodeText)
    })

    it('handles text with tabs and spaces', async () => {
      const widget = createTextareaWidget('normal')
      const onUpdateModelValue = vi.fn()
      renderComponent(widget, 'normal', undefined, onUpdateModelValue)

      const formattedText = '\tIndented line\n  Spaced line\n\t\tDouble indent'
      await setTextareaValueAndTrigger(formattedText)

      expect(onUpdateModelValue).toHaveBeenCalledWith(formattedText)
    })
  })
})

describe('WidgetTextarea contextmenu', () => {
  it('prevents browser menu on first right-click (menu closed)', () => {
    mockIsNodeOptionsOpen.mockReturnValue(false)
    const widget = createTextareaWidget('test')
    renderComponent(widget, 'test')
    const textarea = screen.getByRole('textbox')

    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
    })
    const preventDefaultSpy = vi.spyOn(event, 'preventDefault')
    const stopPropagationSpy = vi.spyOn(event, 'stopPropagation')

    textarea.dispatchEvent(event)

    expect(preventDefaultSpy).toHaveBeenCalled()
    expect(stopPropagationSpy).not.toHaveBeenCalled()
  })

  it('allows browser menu on second right-click (menu open)', () => {
    mockIsNodeOptionsOpen.mockReturnValue(true)
    const widget = createTextareaWidget('test')
    renderComponent(widget, 'test')
    const textarea = screen.getByRole('textbox')

    const event = new MouseEvent('contextmenu', {
      bubbles: true,
      cancelable: true,
    })
    const preventDefaultSpy = vi.spyOn(event, 'preventDefault')
    const stopPropagationSpy = vi.spyOn(event, 'stopPropagation')

    textarea.dispatchEvent(event)

    expect(preventDefaultSpy).not.toHaveBeenCalled()
    expect(stopPropagationSpy).toHaveBeenCalled()
  })
})

describe('WidgetTextarea autocomplete', () => {
  it('uses targeted extension suggestions and closes them when the node becomes read-only', async () => {
    const user = userEvent.setup()
    useExtensionStore().registerExtension({
      name: 'test.VueWidgetCompletion',
      widgetAugmentations: [
        {
          id: 'tags',
          kind: 'text-completion',
          target: { nodeType: 'TestNode', widgetName: 'test_textarea' },
          suggest: () => ['blue eyes', 'blue hair'],
        },
      ],
    })
    render(WidgetTextarea, {
      props: { widgetId: createTextareaWidget(''), nodeType: 'TestNode' },
      global: { plugins: [i18n] },
    })
    const textarea = screen.getByRole('textbox')

    await user.type(textarea, 'blue')

    expect(await screen.findByRole('listbox')).toBeVisible()
    expect(screen.getByRole('option', { selected: true })).toHaveTextContent(
      'blue eyes',
    )
    expect(textarea).toHaveFocus()
    await user.keyboard('{ArrowDown}')
    expect(textarea).toHaveAttribute(
      'aria-activedescendant',
      screen.getByRole('option', { name: 'blue hair' }).id,
    )

    createTextareaWidget('', { read_only: true })
    await nextTick()

    expect(screen.queryByRole('listbox')).toBeNull()
    expect(textarea).toHaveAttribute('readonly')
  })

  it('tells a target predicate and a completion provider which node its widget is on', async () => {
    const user = userEvent.setup()
    const widget = {
      nodeType: 'TestNode',
      widgetName: 'test_textarea',
      nodeLocator: '1',
      rootGraphId: TEST_WIDGET_GRAPH_ID,
    }
    const target = vi.fn(() => true)
    const suggest = vi.fn(() => ['blue eyes'])
    useExtensionStore().registerExtension({
      name: 'test.VueWidgetLocator',
      widgetAugmentations: [
        { id: 'tags', kind: 'text-completion', target, suggest },
      ],
    })
    render(WidgetTextarea, {
      props: { widgetId: createTextareaWidget(''), nodeType: 'TestNode' },
      global: { plugins: [i18n] },
    })

    await user.type(screen.getByRole('textbox'), 'blue')

    expect(await screen.findByRole('listbox')).toBeVisible()
    expect(target).toHaveBeenCalledWith(widget)
    expect(suggest).toHaveBeenLastCalledWith('blue', { widget, textAfter: '' })
  })

  it('tells a text action which node its widget is on', async () => {
    const user = userEvent.setup()
    const transform = vi.fn((value: string) => value)
    useExtensionStore().registerExtension({
      name: 'test.VueWidgetAction',
      widgetAugmentations: [
        {
          id: 'speak',
          kind: 'text-action',
          target: { nodeType: 'TestNode', widgetName: 'test_textarea' },
          label: 'Speak text',
          transform,
        },
      ],
    })
    render(WidgetTextarea, {
      props: {
        widgetId: createTextareaWidget('a fox'),
        modelValue: 'a fox',
        nodeType: 'TestNode',
      },
      global: { plugins: [i18n] },
    })

    await user.click(screen.getByRole('button', { name: 'Speak text' }))

    expect(transform).toHaveBeenCalledExactlyOnceWith('a fox', {
      widget: {
        nodeType: 'TestNode',
        widgetName: 'test_textarea',
        nodeLocator: '1',
        rootGraphId: TEST_WIDGET_GRAPH_ID,
      },
    })
  })
})

describe('WidgetTextarea on a promoted widget', () => {
  it('tells a text action the host node, as the classic canvas does', async () => {
    const { graph, hostNode } = setupComplexPromotionFixture()
    vi.mocked(app).rootGraph = graph
    const id = hostNode.widgets[0]?.widgetId ?? hostNode.inputs[0]?.widgetId
    assert.exists(id)
    const transform = vi.fn((value: string) => value)
    useExtensionStore().registerExtension({
      name: 'test.PromotedWidgetAction',
      widgetAugmentations: [
        {
          id: 'speak',
          kind: 'text-action',
          target: () => true,
          label: 'Speak text',
          transform,
        },
      ],
    })
    render(WidgetTextarea, {
      props: { widgetId: id, modelValue: '', nodeType: hostNode.type },
      global: { plugins: [i18n] },
    })

    await userEvent.click(screen.getByRole('button', { name: 'Speak text' }))

    expect(transform).toHaveBeenCalledWith(expect.any(String), {
      widget: expect.objectContaining({
        nodeLocator: useWorkflowStore().nodeToNodeLocatorId(hostNode),
        rootGraphId: graph.id,
      }),
    })
  })
})

describe('WidgetTextarea shared widget descriptor', () => {
  it("keeps the locator one pack's action receives when another pack writes to it", async () => {
    const user = userEvent.setup()
    const transform = vi.fn((value: string) => value)
    useExtensionStore().registerExtension({
      name: 'test.A',
      widgetAugmentations: [
        {
          id: 'meddle',
          kind: 'hint',
          target: (widget) => {
            Object.assign(widget, { nodeLocator: 'someone-else' })
            return false
          },
          text: () => '',
        },
      ],
    })
    useExtensionStore().registerExtension({
      name: 'test.B',
      widgetAugmentations: [
        {
          id: 'speak',
          kind: 'text-action',
          target: { nodeType: 'TestNode', widgetName: 'test_textarea' },
          label: 'Speak text',
          transform,
        },
      ],
    })
    render(WidgetTextarea, {
      props: {
        widgetId: createTextareaWidget('a fox'),
        modelValue: 'a fox',
        nodeType: 'TestNode',
      },
      global: { plugins: [i18n] },
    })

    await user.click(screen.getByRole('button', { name: 'Speak text' }))

    expect(transform).toHaveBeenCalledExactlyOnceWith('a fox', {
      widget: {
        nodeType: 'TestNode',
        widgetName: 'test_textarea',
        nodeLocator: '1',
        rootGraphId: TEST_WIDGET_GRAPH_ID,
      },
    })
  })
})

describe('WidgetTextarea expand to editor', () => {
  function registerTextWidget(
    init: { label?: string; options?: IWidgetOptions } = {},
  ) {
    return registerTestWidget({ value: 'a portrait', name: 'text', ...init })
  }

  function registerLinkedTextWidget() {
    const graph = new LGraph()
    vi.mocked(app).rootGraph = graph
    const source = new LGraphNode('Source')
    source.addOutput('text', 'STRING')
    graph.add(source)
    const target = new LGraphNode('Target')
    target.addInput('text', 'STRING', { widget: { name: 'text' } })
    target.addWidget('text', 'text', 'a portrait', () => {})
    graph.add(target)
    source.connect(0, target, 0)
    return widgetId(graph.id, target.id, 'text')
  }

  function renderWithDialogHost(
    id: WidgetId = registerTextWidget(),
    { inSidePanel = false }: { inSidePanel?: boolean } = {},
  ) {
    const graph = createTestRootGraph()
    const node = new LGraphNode('CLIP Text Encode')
    graph.add(node)
    node.addWidget('textarea', 'text', 'a portrait', () => {})
    useCanvasStore().currentGraph = graph
    const onUpdateModelValue = vi.fn()
    render(GlobalDialog, { global: { plugins: [i18n] } })
    const view = render(WidgetTextarea, {
      props: {
        widgetId: id,
        nodeId: node.id,
        nodeTitle: 'CLIP Text Encode',
        modelValue: 'a portrait',
        'onUpdate:modelValue': onUpdateModelValue,
      },
      global: {
        plugins: [i18n],
        mocks: { $t: (msg: string) => msg },
        provide: { [HideLayoutFieldKey]: inSidePanel },
      },
    })
    return { node, onUpdateModelValue, view }
  }

  async function openEditor() {
    await userEvent.click(
      screen.getByRole('button', { name: 'textEditor.expand' }),
    )
    const dialog = await screen.findByRole('dialog')
    return { dialog, editor: within(dialog).getByRole('textbox') }
  }

  it('tells a text action in the editor which node its widget is on', async () => {
    const transform = vi.fn((value: string) => value)
    useExtensionStore().registerExtension({
      name: 'test.EditorAction',
      widgetAugmentations: [
        {
          id: 'speak',
          kind: 'text-action',
          target: () => true,
          label: 'Speak text',
          transform,
        },
      ],
    })
    renderWithDialogHost()
    const { dialog } = await openEditor()

    await userEvent.click(
      within(dialog).getByRole('button', { name: 'Speak text' }),
    )

    expect(transform).toHaveBeenCalledExactlyOnceWith('a portrait', {
      widget: {
        nodeType: '',
        widgetName: 'text',
        nodeLocator: '1',
        rootGraphId: TEST_WIDGET_GRAPH_ID,
      },
    })
  })

  it.for<{
    state: string
    register: () => WidgetId
    shown: boolean
  }>([
    { state: 'editable', register: () => registerTextWidget(), shown: true },
    {
      state: 'read-only',
      register: () => registerTextWidget({ options: { read_only: true } }),
      shown: true,
    },
    { state: 'linked', register: registerLinkedTextWidget, shown: false },
  ])('shows the expand button when $state: $shown', ({ register, shown }) => {
    renderWithDialogHost(register())

    const actions = screen.getByRole('group', { name: 'g.actions' })

    expect(
      Boolean(
        within(actions).queryByRole('button', { name: 'textEditor.expand' }),
      ),
    ).toBe(shown)
  })

  it('reports the dialog arm as exposed when Expand opens the dialog', async () => {
    const expose = vi.spyOn(usePromptEditorExperimentStore(), 'expose')
    renderWithDialogHost()

    await openEditor()

    expect(expose).toHaveBeenCalledWith('control')
  })

  describe('with the dialog arm served', () => {
    beforeEach(() => {
      useRemoteConfigStore().acceptConfig(
        { 'prompt-editor-surface': 'control' },
        true,
      )
    })

    afterEach(() => {
      useRemoteConfigStore().invalidate()
    })

    it.for([
      { context: 'app mode', inSidePanel: false, appMode: true },
      { context: 'the side panel', inSidePanel: true, appMode: false },
    ])(
      'leaves the session out of the experiment in $context, where the panel could not open',
      async ({ inSidePanel, appMode }) => {
        useCanvasStore().linearMode = appMode
        renderWithDialogHost(registerTextWidget(), { inSidePanel })

        await openEditor()

        expect(telemetry.trackPromptEditorExposure).not.toHaveBeenCalled()
        expect(telemetry.trackPromptEditorOpened).toHaveBeenCalledWith({
          surface: 'dialog',
          trigger: 'expand_button',
        })
      },
    )
  })

  describe('with the panel arm served', () => {
    beforeEach(() => {
      useRemoteConfigStore().acceptConfig(
        { 'prompt-editor-surface': 'panel' },
        true,
      )
    })

    afterEach(() => {
      useRemoteConfigStore().invalidate()
    })

    it('opens the prompt panel on its node instead of the dialog', async () => {
      const { node } = renderWithDialogHost()

      await userEvent.click(
        screen.getByRole('button', { name: 'textEditor.expand' }),
      )

      expect(usePromptPanelStore().target?.node).toBe(node)
      expect(screen.queryByRole('dialog')).toBeNull()
      expect(telemetry.trackPromptEditorExposure).toHaveBeenCalledWith({
        variant: 'panel',
        '$feature/prompt-editor-surface': 'panel',
      })
    })

    it('reports no panel exposure when the panel cannot open', async () => {
      vi.spyOn(usePromptPanelStore(), 'canOpen').mockReturnValue(false)
      renderWithDialogHost()

      await openEditor()

      expect(telemetry.trackPromptEditorExposure).not.toHaveBeenCalledWith(
        expect.objectContaining({ variant: 'panel' }),
      )
    })

    it.for([
      {
        state: 'app mode',
        hidePanel: () => (useCanvasStore().linearMode = true),
      },
      {
        state: 'focus mode',
        hidePanel: () => (usePromptPanelStore().isPanelHidden = true),
      },
    ])(
      'falls back to the dialog in $state without reporting exposure',
      async ({ hidePanel }) => {
        hidePanel()
        renderWithDialogHost()

        await openEditor()

        expect(usePromptPanelStore().isActive).toBe(false)
        expect(telemetry.trackPromptEditorExposure).not.toHaveBeenCalled()
      },
    )

    it('opens the dialog from the side panel, which also lists widgets of nodes inside subgraphs', async () => {
      renderWithDialogHost(registerTextWidget(), { inSidePanel: true })

      await openEditor()

      expect(usePromptPanelStore().isActive).toBe(false)
    })
  })

  it.for([
    { label: undefined, title: 'text · CLIP Text Encode' },
    { label: 'Prompt', title: 'Prompt · CLIP Text Encode' },
  ])('opens a dialog titled "$title"', async ({ label, title }) => {
    renderWithDialogHost(registerTextWidget({ label }))

    await openEditor()

    expect(screen.getByRole('dialog', { name: title })).toBeVisible()
  })

  it('writes each keystroke to the widget value while the dialog is open', async () => {
    const { onUpdateModelValue } = renderWithDialogHost()

    const { editor } = await openEditor()
    await userEvent.type(editor, ' at dusk')

    expect(onUpdateModelValue).toHaveBeenCalledTimes(' at dusk'.length)
    expect(onUpdateModelValue).toHaveBeenLastCalledWith('a portrait at dusk')
  })

  it('opens a read-only widget in a read-only editor', async () => {
    const { onUpdateModelValue } = renderWithDialogHost(
      registerTextWidget({ options: { read_only: true } }),
    )

    const { editor } = await openEditor()
    await userEvent.type(editor, 'more')

    expect(editor).toHaveAttribute('readonly')
    expect(onUpdateModelValue).not.toHaveBeenCalled()
  })

  it("keeps the widget's native textarea limits in the editor", async () => {
    const options = { multiline: true, maxlength: 12 }
    renderWithDialogHost(registerTextWidget({ options }))
    const { editor } = await openEditor()
    expect(editor).toHaveAttribute('maxlength', '12')

    const changed = { multiline: true, maxlength: 4 }
    registerTextWidget({ options: changed })
    await nextTick()

    expect(editor).toHaveAttribute('maxlength', '4')
  })

  it('opens a disabled widget read-only with its text still selectable', async () => {
    renderWithDialogHost(registerTextWidget({ options: { disabled: true } }))

    const { editor } = await openEditor()

    expect(editor).toHaveAttribute('readonly')
    expect(editor).toBeEnabled()
  })

  it('closes the dialog when the widget unmounts', async () => {
    const { view } = renderWithDialogHost()

    await openEditor()
    view.unmount()

    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull())
  })
})
