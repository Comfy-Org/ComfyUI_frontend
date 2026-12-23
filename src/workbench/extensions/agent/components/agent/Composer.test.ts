import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { useTelemetry } from '@comfyorg/telemetry'
import userEvent from '@testing-library/user-event'
import {
  isInaccessible,
  render,
  screen,
  waitFor,
  within,
} from '@testing-library/vue'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi,
} from 'vitest'
import { defineComponent, h, nextTick, ref, shallowRef } from 'vue'
import type { ShallowRef } from 'vue'
import type { ComponentProps } from 'vue-component-type-helpers'

import { useToast } from '@/components/ui/toast/toastStore'
import { i18n } from '@/i18n'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { consultEscapeOverride } from '@/platform/keybindings/escapeOverride'
import { StorageKeys } from '@/platform/workflow/persistence/base/storageKeys'
import { buildEntryPointContext } from '@/platform/workflowErrors/agentEntryPoint'
import type { AgentErrorContext } from '@/platform/workflowErrors/agentErrorContext'
import { api } from '@/scripts/api'
import { isNodeEmphasized } from '@/systems/nodeEmphasisSystem'
import { selectedNodeKey } from '@/workbench/extensions/agent/composables/agent/useCanvasSelection'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'
import { useAgentPromptQueueStore } from '@/workbench/extensions/agent/stores/agent/agentPromptQueueStore'
import { useAgentRunModeStore } from '@/workbench/extensions/agent/stores/agent/agentRunModeStore'
import type {
  WorkflowReference,
  WorkflowReferenceMetadata,
  WorkflowReferenceOption,
} from '@/workbench/extensions/agent/types/workflowReference'
import type { AgentStarterPromptAttribution } from '@/workbench/extensions/agent/utils/starterPrompts'

import Composer from './Composer.vue'
import { setupInlinePromptEditorDom } from './composer/inlinePromptEditorTestSetup'

setupInlinePromptEditorDom()

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('@/scripts/api'))
vi.mock(import('@comfyorg/telemetry'))
vi.mock(import('@/workbench/extensions/agent/services/agent/agentAuth'))
const fetchApi = vi.mocked(api.fetchApi)
const telemetryProvider = useTelemetry()
assert.exists(telemetryProvider)
const telemetry = vi.mocked(telemetryProvider)

function jsonResponse(status: number, body: unknown): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

function mount(
  {
    workflowReferences,
    ...props
  }: ComponentProps<typeof Composer> & {
    workflowReferences?: WorkflowReference[]
  } = {},
  attrs: Record<string, unknown> = {},
) {
  if (workflowReferences)
    useAgentComposerStore().setWorkflowReferences(workflowReferences)
  const selectWorkflowReference = vi.fn(
    async (workflow: WorkflowReferenceOption) => ({
      id: workflow.id ?? 'saved-scratch',
      name: workflow.name,
    }),
  )
  const view = render(Composer, {
    props: { hasWorkflowTarget: true, selectWorkflowReference, ...props },
    attrs,
    global: {
      plugins: [i18n],
    },
  })
  return { ...view, selectWorkflowReference }
}

describe('Composer', () => {
  it('keeps queued messages in a card outside the composer card', () => {
    const composer = useAgentComposerStore()
    const queue = useAgentPromptQueueStore()
    composer.setText('first')
    queue.enqueueFromComposer('first', [], [])
    queue.begin(queue.items[0].id)
    composer.setText('second')
    queue.enqueueFromComposer('second', [], [])
    composer.clearDraft()
    mount()

    const queued = screen.getByTestId('agent-prompt-queue')
    expect(queued).toBeVisible()
    expect(
      within(queued).queryByTestId('composer-input-box'),
    ).not.toBeInTheDocument()
    expect(screen.getByTestId('composer-input-box')).toBeVisible()
  })

  it('lists only waiting messages, not the one the agent is working on', async () => {
    const composer = useAgentComposerStore()
    const queue = useAgentPromptQueueStore()
    composer.setText('first')
    queue.enqueueFromComposer('first', [], [])
    queue.begin(queue.items[0].id)
    composer.clearDraft()
    mount()

    expect(screen.queryByTestId('agent-prompt-queue')).toBeNull()

    composer.setText('second')
    queue.enqueueFromComposer('second', [], [])
    composer.clearDraft()
    await nextTick()

    const queued = screen.getByTestId('agent-prompt-queue')
    expect(within(queued).getByText('second')).toBeVisible()
    expect(within(queued).queryByText('first')).toBeNull()
  })

  it('clears an untouched greeting prefilled after the editor mounts', async () => {
    mount()
    const store = useAgentComposerStore()
    const release = store.prefillGreeting('Help me improve this workflow')
    assert.exists(release)
    await nextTick()
    expect(screen.getByRole('textbox')).toHaveTextContent(
      'Help me improve this workflow',
    )

    release()
    await nextTick()

    expect(screen.getByRole('textbox')).toHaveTextContent(/^$/)
    expect(store.draft).toBe('')
  })

  it('preserves a greeting replaced by an identical user paste', async () => {
    mount()
    const store = useAgentComposerStore()
    const text = 'Help me improve this workflow'
    const release = store.prefillGreeting(text)
    assert.exists(release)
    await nextTick()
    const editor = screen.getByRole('textbox')

    await userEvent.click(editor)
    await userEvent.keyboard('{Control>}a{/Control}')
    await userEvent.paste(text)
    release()
    await nextTick()

    expect(editor).toHaveTextContent(text)
    expect(store.draft).toBe(text)
  })

  it.for(['@unmatched text', '@Nodes unmatched'])(
    'sends an unmatched mention query with Enter: %s',
    async (text) => {
      const view = mount()
      await userEvent.click(screen.getByRole('textbox'))
      await userEvent.paste(text)
      await userEvent.keyboard('{Enter}')
      expect(view.emitted().send).toHaveLength(1)
    },
  )
  it('skips the disabled Nodes section during keyboard selection', async () => {
    mount({
      nodeReferenceDisabledReason: 'Please select a workflow first',
      availableWorkflows: [{ id: 'ref', name: 'Reference' }],
    })
    await userEvent.click(screen.getByRole('textbox'))
    await userEvent.paste('@')
    await userEvent.keyboard('{Enter}')
    expect(screen.getByRole('menuitem', { name: 'Reference' })).toBeVisible()
  })
  beforeEach(() => {
    vi.useRealTimers()
    vi.stubGlobal(
      'ResizeObserver',
      class {
        observe() {}
        unobserve() {}
        disconnect() {}
      },
    )
  })

  it('submits a follow-up draft on Enter while a previous send is submitting, so it can be queued', async () => {
    useAgentComposerStore().setText('Next draft')
    const { emitted } = mount({ submitting: true })
    const textbox = screen.getByRole('textbox')
    await userEvent.click(textbox)
    await userEvent.keyboard('{Enter}')
    expect(emitted().stop).toBeUndefined()
    expect(emitted().send).toEqual([['Next draft', []]])
  })

  it('sends a Send click while a previous send is still submitting, so it can be queued', async () => {
    useAgentComposerStore().setText('Next draft')
    const { emitted } = mount({ submitting: true })

    await userEvent.click(
      screen.getByRole('button', { name: i18n.global.t('agent.send') }),
    )

    expect(emitted().send).toHaveLength(1)
  })

  it('keeps Stop available while workflow extraction blocks sending', () => {
    useAgentComposerStore().setText('Next draft')
    mount({ streaming: true, derivingWorkflow: true })

    expect(
      screen.getByRole('button', { name: i18n.global.t('agent.stop') }),
    ).toBeEnabled()
  })

  it('prevents switching to a queued draft until workflow extraction finishes', async () => {
    const composer = useAgentComposerStore()
    const queue = useAgentPromptQueueStore()
    composer.setText('queued')
    queue.enqueueFromComposer('queued', [], [])
    composer.setText('original')
    const { rerender } = mount({ derivingWorkflow: true })
    const edit = screen.getByRole('button', {
      name: i18n.global.t('agent.queue.edit'),
    })

    expect(edit).toBeDisabled()
    await userEvent.click(edit)
    expect(screen.getByRole('textbox')).toHaveTextContent('original')

    await rerender({ derivingWorkflow: false })
    expect(edit).toBeEnabled()
    await userEvent.click(edit)
    expect(screen.getByRole('textbox')).toHaveTextContent('queued')
  })

  it('prevents leaving a queued draft while workflow extraction is pending', () => {
    const composer = useAgentComposerStore()
    const queue = useAgentPromptQueueStore()
    queue.enqueueFromComposer('queued', [], [])
    composer.setText('original')
    expect(queue.startEdit(queue.items[0].id)).toBe(true)

    mount({ derivingWorkflow: true })

    expect(
      screen.getByRole('button', {
        name: i18n.global.t('agent.queue.cancelEdit'),
      }),
    ).toBeDisabled()
  })

  it('does not stop the active turn when an emptied queued prompt is submitted with Enter', async () => {
    const composer = useAgentComposerStore()
    const queue = useAgentPromptQueueStore()
    composer.setText('first')
    queue.enqueueFromComposer('first', [], [])
    queue.begin(queue.items[0].id)
    composer.setText('second')
    queue.enqueueFromComposer('second', [], [])
    composer.clearDraft()
    expect(queue.startEdit(queue.items[1].id)).toBe(true)
    composer.setText('')
    const { emitted } = mount({ streaming: true })

    await userEvent.type(screen.getByRole('textbox'), '{Enter}')

    expect(emitted().stop).toBeUndefined()
    expect(emitted().send).toBeUndefined()
  })

  it('submits a non-empty queued prompt edit on Enter while running without stopping the active run', async () => {
    const composer = useAgentComposerStore()
    const queue = useAgentPromptQueueStore()
    composer.setText('first')
    queue.enqueueFromComposer('first', [], [])
    queue.begin(queue.items[0].id)
    composer.setText('second')
    queue.enqueueFromComposer('second', [], [])
    composer.clearDraft()
    expect(queue.startEdit(queue.items[1].id)).toBe(true)
    composer.setText('revised second')
    const { emitted } = mount({ streaming: true })

    await userEvent.type(screen.getByRole('textbox'), '{Enter}')

    expect(emitted().stop).toBeUndefined()
    expect(emitted().send).toEqual([['revised second', []]])
  })

  it('submits a follow-up draft on Enter while running without stopping the active run', async () => {
    const { emitted } = mount({ streaming: true })
    const textbox = screen.getByRole('textbox')
    await userEvent.type(textbox, 'Next draft{Enter}')
    expect(emitted().stop).toBeUndefined()
    expect(emitted().send).toEqual([['Next draft', []]])
  })

  it.for([
    { label: 'empty draft', props: { streaming: true }, text: '' },
    {
      label: 'derivingWorkflow',
      props: { streaming: true, derivingWorkflow: true },
      text: 'Next draft',
    },
    {
      label: 'workflowSelecting',
      props: { streaming: true, workflowSelecting: true },
      text: 'Next draft',
    },
    {
      label: 'missing workflow target',
      props: { streaming: true, hasWorkflowTarget: false },
      text: 'Next draft',
    },
    {
      label: 'openingChat',
      props: { streaming: true, openingChat: true },
      text: 'Next draft',
    },
  ])(
    'ignores Enter while running when blocked by $label without stopping the active run',
    async ({ props, text }) => {
      const { emitted } = mount(props)
      const textbox = screen.getByRole('textbox')
      await userEvent.type(textbox, `${text}{Enter}`)
      expect(emitted().stop).toBeUndefined()
      expect(emitted().send).toBeUndefined()
    },
  )

  it('attaches the error context as an inline reference and serializes it into the sent message', async () => {
    useAgentComposerStore().setErrorContext({
      scope: 'card',
      count: 1,
      label: 'Execution failed',
      severity: 'error',
      problems: [
        {
          category: 'execution_failure',
          message: 'RuntimeError: boom',
          nodeId: '5',
          nodeType: 'KSampler',
        },
      ],
    })
    const view = mount()

    expect(await screen.findByTestId('error-reference-chip')).toBeVisible()
    await userEvent.click(screen.getByRole('textbox'))
    await userEvent.paste('Can you fix this?')
    await userEvent.keyboard('{Enter}')

    const sent = view.emitted().send as [string, ...unknown[]][]
    expect(sent).toHaveLength(1)
    const [text] = sent[0]
    expect(text).toContain('Can you fix this?')
    expect(text).toContain('[Execution failure]')
    expect(text).toContain('RuntimeError: boom')
  })

  it('removes the inline error reference on request', async () => {
    useAgentComposerStore().setErrorContext({
      scope: 'card',
      count: 2,
      label: 'Missing Inputs',
      severity: 'warning',
      problems: [
        { category: 'missing_media', message: 'image missing' },
        { category: 'missing_media', message: 'video missing' },
      ],
    })
    mount()

    expect(
      await screen.findByTestId('error-reference-count'),
    ).toHaveTextContent('2')
    await userEvent.click(screen.getByTestId('error-reference-remove'))

    expect(screen.queryByTestId('error-reference-chip')).toBeNull()
    expect(useAgentComposerStore().errorContext).toBeNull()
  })

  it('deletes the inline error reference with Backspace', async () => {
    useAgentComposerStore().setErrorContext({
      scope: 'card',
      count: 1,
      label: 'Execution failed',
      severity: 'error',
      problems: [{ category: 'execution_failure', message: 'boom' }],
    })
    mount()

    await screen.findByTestId('error-reference-chip')
    const editor = screen.getByRole('textbox')
    await userEvent.click(editor)
    await userEvent.keyboard('{Backspace}{Backspace}')

    expect(screen.queryByTestId('error-reference-chip')).toBeNull()
    expect(useAgentComposerStore().errorContext).toBeNull()
  })

  function renderComposerWhenPanelOpens() {
    const selectWorkflowReference = vi.fn(
      async (workflow: WorkflowReferenceOption) => ({
        id: workflow.id ?? 'saved-scratch',
        name: workflow.name,
      }),
    )
    const Harness = defineComponent({
      setup() {
        const panel = useAgentPanelStore()
        return () =>
          h('div', [
            h('button', { type: 'button' }, 'Elsewhere'),
            panel.isOpen
              ? h(Composer, {
                  hasWorkflowTarget: true,
                  selectWorkflowReference,
                })
              : null,
          ])
      },
    })
    render(Harness, { global: { plugins: [i18n] } })
  }

  it('replaces an untouched entry point ask after it round-trips through the editor', async () => {
    useAgentPanelStore().open('topbar_button')
    renderComposerWhenPanelOpens()
    await nextTick()
    const store = useAgentComposerStore()

    store.setErrorContext(
      buildEntryPointContext('template_search', {
        label: 'gguf',
        problems: [{ message: 'gguf' }],
      }),
      'Help me find or build a workflow for this.',
    )
    await nextTick()
    await nextTick()
    store.setErrorContext(
      buildEntryPointContext('node_search', {
        label: 'ipadapter',
        problems: [{ message: 'ipadapter' }],
      }),
      'Find the node pack for this and install it.',
    )
    await nextTick()

    expect(store.prompt.text).toBe(
      ' Find the node pack for this and install it.',
    )
    expect(screen.getByRole('textbox')).toHaveTextContent(
      'ipadapter Find the node pack for this and install it.',
    )
  })

  it.for(['closed', 'open'] as const)(
    'an error attachment focuses the %s composer after the chip',
    async (panelState) => {
      const panel = useAgentPanelStore()
      if (panelState === 'open') panel.open('topbar_button')
      const issue: AgentErrorContext = {
        scope: 'single',
        label: 'SaveImage failed',
        count: 1,
        severity: 'error',
        problems: [{ category: 'execution_failure', message: 'boom' }],
      }
      renderComposerWhenPanelOpens()
      await nextTick()
      await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }))

      useAgentComposerStore().setErrorContext(issue)
      if (panelState === 'closed') panel.open('error_context')
      await nextTick()

      const textbox = screen.getByRole('textbox')
      expect(textbox).toHaveFocus()
      await userEvent.keyboard('now')
      const prompt = useAgentComposerStore().prompt
      expect(prompt.text).toBe(' now')
      expect(prompt.references[0]).toMatchObject({
        kind: 'error',
        textOffset: 0,
      })
      expect(useAgentComposerStore().pendingCaret).toBeNull()
    },
  )

  it('a focus request focuses the already open composer at the end of the draft', async () => {
    useAgentPanelStore().open('topbar_button')
    renderComposerWhenPanelOpens()
    await nextTick()
    useAgentComposerStore().applyEditorPrompt({ text: 'draft', references: [] })
    await nextTick()
    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }))

    useAgentComposerStore().focusAtEnd()
    await nextTick()

    const textbox = screen.getByRole('textbox')
    expect(textbox).toHaveFocus()
    await userEvent.keyboard('!')
    expect(useAgentComposerStore().prompt.text).toBe('draft!')
  })

  it('a focus request made before the draft is restored lands at the end of the restored draft', async () => {
    renderComposerWhenPanelOpens()
    await nextTick()
    await userEvent.click(screen.getByRole('button', { name: 'Elsewhere' }))

    useAgentComposerStore().focusAtEnd()
    useAgentComposerStore().applyEditorPrompt({ text: 'hello', references: [] })
    useAgentPanelStore().open('topbar_button')
    await nextTick()

    expect(screen.getByRole('textbox')).toHaveFocus()
    await userEvent.keyboard('!')
    expect(useAgentComposerStore().prompt.text).toBe('hello!')
  })

  it('puts the caret at the end of a draft restored into the empty editor', async () => {
    useAgentPanelStore().open('topbar_button')
    renderComposerWhenPanelOpens()
    await nextTick()
    useAgentComposerStore().focusAtEnd()
    await nextTick()
    expect(screen.getByRole('textbox')).toHaveFocus()

    const store = useAgentComposerStore()
    store.setText('hello')
    store.resetPromptHistory()
    await nextTick()

    await userEvent.keyboard('!')
    expect(store.prompt.text).toBe('hello!')
  })

  it('blocks all node entry points and explains why while workflow references remain available', async () => {
    const reason = 'Please select a workflow first'
    const props = {
      nodeReferenceDisabledReason: reason,
      getMentionNodes: () => [{ id: '7', title: 'KSampler' }],
    }
    const { emitted } = mount(props)
    await userEvent.click(screen.getByRole('button', { name: 'Add to prompt' }))
    const plusNodes = screen.getByRole('menuitem', { name: 'Nodes' })
    expect(plusNodes).toHaveAttribute('aria-disabled', 'true')
    expect(plusNodes).toHaveAccessibleDescription(reason)
    await userEvent.click(plusNodes)
    expect(emitted().selectNodes).toBeUndefined()
    await userEvent.keyboard('{Escape}')

    const input = screen.getByRole('textbox')
    await userEvent.click(input)
    await userEvent.paste('@')
    const nodes = screen.getByRole('menuitem', { name: 'Nodes' })
    expect(nodes).toHaveAttribute('aria-disabled', 'true')
    expect(nodes).toHaveAccessibleDescription(reason)
    await userEvent.keyboard('{Enter}')
    expect(screen.queryByRole('menuitem', { name: 'KSampler' })).toBeNull()
    expect(screen.getByRole('menuitem', { name: 'Back' })).toBeVisible()
    expect(emitted().requestWorkflowReferences).toHaveLength(1)
    expect(emitted().mentionPick).toBeUndefined()
  })

  it.for([
    {
      entryPoint: 'add menu',
      open: () =>
        userEvent.click(screen.getByRole('button', { name: 'Add to prompt' })),
      target: () => screen.getByRole('menuitem', { name: 'Nodes' }),
    },
    {
      entryPoint: 'mention menu',
      open: async () => {
        await userEvent.click(screen.getByRole('textbox'))
        await userEvent.paste('@')
      },
      target: () => screen.getByRole('menuitem', { name: 'Nodes' }),
    },
  ])(
    'shows why nodes are blocked in a tooltip on the $entryPoint',
    async ({ open, target }) => {
      const reason = 'Please select a workflow first'
      mount({ nodeReferenceDisabledReason: reason })

      await open()
      await userEvent.hover(target())

      expect(await screen.findByRole('tooltip')).toHaveTextContent(reason)
    },
  )

  it('invalidates an open Nodes submenu when the viewed workflow becomes ineligible', async () => {
    const { rerender, emitted } = mount({
      getMentionNodes: () => [{ id: '7', title: 'KSampler' }],
    })
    await userEvent.click(screen.getByRole('textbox'))
    await userEvent.paste('@')
    await userEvent.keyboard('{Enter}')
    expect(screen.getByRole('menuitem', { name: 'KSampler' })).toBeVisible()
    await rerender({
      nodeReferenceDisabledReason: 'Switch to Portrait to add nodes.',
    })
    expect(screen.queryByRole('menuitem', { name: 'KSampler' })).toBeNull()
    expect(screen.getByRole('menuitem', { name: 'Nodes' })).toHaveAttribute(
      'aria-disabled',
      'true',
    )
    await userEvent.keyboard('{Enter}')
    expect(emitted().mentionPick).toBeUndefined()
  })

  it('uses one primary action in the empty composer placeholder', () => {
    mount()

    expect(screen.getByText('Describe what you want to create')).toBeVisible()
  })

  it.for([
    { tray: 'empty', attachments: [] },
    {
      tray: 'with an asset',
      attachments: [{ id: 'asset', name: 'cat.png', ref: 'cat.png' }],
    },
  ])(
    'hides the hint while typing and restores it after clearing (tray=$tray)',
    async ({ attachments }) => {
      const store = useAgentComposerStore()
      store.replaceDraft({ text: '', workflowReferences: [], attachments })
      mount()
      const box = screen.getByRole('textbox')
      expect(screen.getByText('Describe what you want to create')).toBeVisible()

      await userEvent.click(box)
      await userEvent.paste('hello')

      expect(store.draft).toBe('hello')
      expect(
        isInaccessible(screen.getByText('Describe what you want to create')),
      ).toBe(true)

      await userEvent.keyboard('{Control>}a{/Control}{Backspace}')
      expect(store.draft).toBe('')
      expect(screen.getByText('Describe what you want to create')).toBeVisible()
      expect(store.attachments).toEqual(attachments)
    },
  )

  it('enters graph selection mode with the keyboard from Add to prompt', async () => {
    const getMentionNodes = vi.fn(() => [])
    const { emitted } = mount({ getMentionNodes })
    await userEvent.click(screen.getByRole('button', { name: 'Add to prompt' }))
    screen.getByRole('menuitem', { name: 'Nodes' }).focus()
    await userEvent.keyboard('{Enter}')

    expect(emitted().selectNodes).toHaveLength(1)
    expect(getMentionNodes).not.toHaveBeenCalled()
  })

  it('opens the node and workflow reference picker when typing @', async () => {
    mount({ getMentionNodes: () => [{ id: '7', title: 'KSampler' }] })
    const textbox = screen.getByRole('textbox')

    await userEvent.click(textbox)
    await userEvent.keyboard('@')

    expect(textbox).toHaveTextContent('@')
    expect(screen.getByRole('menuitem', { name: 'Nodes' })).toBeVisible()
    expect(screen.getByRole('menuitem', { name: 'Workflows' })).toBeVisible()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Nodes' }))
    expect(screen.getByRole('menuitem', { name: 'KSampler' })).toBeVisible()
  })

  it('enters graph selection mode from a click in Add to prompt', async () => {
    const { emitted } = mount({ getMentionNodes: vi.fn(() => []) })

    await userEvent.click(screen.getByRole('button', { name: 'Add to prompt' }))
    await userEvent.click(screen.getByRole('menuitem', { name: 'Nodes' }))

    expect(emitted().selectNodes).toHaveLength(1)
    expect(screen.getByRole('textbox')).not.toHaveFocus()
  })

  it.for([
    {
      preceding: 'a word followed by a space',
      text: 'edit this',
      typed: ' @',
      draft: 'edit this @',
    },
    {
      preceding: 'a space',
      text: 'edit this ',
      typed: '@',
      draft: 'edit this @',
    },
  ])(
    'opens the Reference menu when typing @ after $preceding',
    async ({ text, typed, draft }) => {
      mount({ getMentionNodes: () => [{ id: '7', title: 'KSampler' }] })
      await userEvent.click(screen.getByRole('textbox'))
      await userEvent.paste(text)

      await userEvent.keyboard(typed)

      expect(useAgentComposerStore().draft).toBe(draft)
      expect(screen.getByRole('menuitem', { name: 'Nodes' })).toBeVisible()
    },
  )

  it('replaces selected text with a Reference trigger when typing @', async () => {
    mount()
    await userEvent.click(screen.getByRole('textbox'))
    await userEvent.paste('edit this')
    await userEvent.keyboard('{Control>}a{/Control}@')

    expect(useAgentComposerStore().draft).toBe('@')
    expect(screen.getByRole('menuitem', { name: 'Nodes' })).toBeVisible()
  })

  it('opens the Reference picker when typing @ before an adjacent reference chip', async () => {
    const store = useAgentComposerStore()
    store.replaceDraft({
      text: 'hello world',
      workflowReferences: [
        { id: 'workflow', name: 'Reference', textOffset: 5 },
      ],
      attachments: [],
    })
    mount()
    const textbox = screen.getByRole('textbox')
    const chip = await screen.findByTestId('workflow-reference-chip')
    await userEvent.click(textbox)
    const caret = document.createRange()
    caret.setStartBefore(chip)
    caret.collapse(true)
    document.getSelection()?.removeAllRanges()
    document.getSelection()?.addRange(caret)
    document.dispatchEvent(new Event('selectionchange'))

    await userEvent.keyboard(' @')

    expect(store.draft).toBe('hello @ world')
    expect(store.workflowReferences).toEqual([
      { id: 'workflow', name: 'Reference', textOffset: 7 },
    ])
    expect(screen.getByRole('menuitem', { name: 'Nodes' })).toBeVisible()
  })

  it('retains the draft on Enter while a workflow selection is saving', async () => {
    useAgentComposerStore().setText('keep this draft')
    const { emitted, rerender } = mount({ workflowSelecting: true })
    const box = screen.getByRole('textbox')
    await userEvent.click(box)
    await userEvent.keyboard('{Enter}')
    expect(useAgentComposerStore().draft).toBe('keep this draft')
    expect(screen.getByRole('button', { name: 'Send' })).toBeDisabled()
    expect(emitted().send).toBeUndefined()

    await rerender({ workflowSelecting: false })
    expect(emitted().send).toBeUndefined()
    await userEvent.keyboard('{Enter}')
    expect(emitted().send).toHaveLength(1)
  })

  it('shows send as disabled while an embedded workflow is being lifted', async () => {
    useAgentComposerStore().setText('look at this')
    const { emitted, rerender } = mount({ derivingWorkflow: true })
    const send = screen.getByRole('button', { name: 'Send' })
    expect(send).toBeDisabled()

    await userEvent.click(screen.getByRole('textbox'))
    await userEvent.keyboard('{Enter}')
    expect(emitted().send).toBeUndefined()

    await rerender({ derivingWorkflow: false })
    expect(send).toBeEnabled()
  })

  it('disables send when empty and enables once text is typed', async () => {
    mount()
    const send = screen.getByRole('button', { name: 'Send' })
    expect(send).toBeDisabled()

    await userEvent.click(screen.getByRole('textbox'))
    await userEvent.paste('hello')
    expect(send).toBeEnabled()

    await userEvent.hover(send)
    expect(await screen.findByTestId('tooltip-content')).toHaveTextContent(
      'Send',
    )
  })

  it('disables send while allowing typing when there is no workflow target', async () => {
    const { emitted } = mount({ hasWorkflowTarget: false })
    const box = screen.getByRole('textbox')
    const send = screen.getByRole('button', { name: 'Send' })

    await userEvent.click(box)
    await userEvent.type(box, 'keep draft{Enter}')

    expect(box).toHaveTextContent('keep draft')
    expect(send).toBeDisabled()
    expect(emitted().send).toBeUndefined()
  })

  it('keeps Stop enabled while running even without a workflow target', async () => {
    const { emitted } = mount({ hasWorkflowTarget: false, streaming: true })
    const box = screen.getByRole('textbox')
    const stop = screen.getByRole('button', { name: 'Stop' })

    expect(stop).toBeEnabled()
    await userEvent.click(box)
    await userEvent.type(box, 'draft while running')

    const stopAfterTyping = screen.getByRole('button', { name: 'Stop' })
    expect(stopAfterTyping).toBeEnabled()
    await userEvent.click(stopAfterTyping)
    expect(emitted().stop).toHaveLength(1)
  })

  it('renders without vue-i18n message compilation errors', async () => {
    mount({ canAttach: true, canOpenAssets: true })

    // The menu strings only compile once reka mounts the lazy menu content.
    await openAddMenu()
    await screen.findByRole('menuitem', { name: 'Upload images or files' })

    // Unescaped syntax characters (@, |, {) in a locale message compile to an
    // error and silently fall back to the raw string.
    expect(vi.mocked(console.error).mock.calls.flat().join(' ')).not.toContain(
      'Message compilation error',
    )
  })

  it('emits trimmed text and leaves the draft for the submission owner', async () => {
    useAgentComposerStore().setText('  make art  ')
    const { emitted } = mount()
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(emitted().send[0]).toEqual(['make art', []])
    expect(useAgentComposerStore().draft).toBe('  make art  ')
  })

  it('sends on Enter but not on Shift+Enter', async () => {
    const { emitted } = mount()
    const box = screen.getByRole('textbox')
    await userEvent.click(box)
    await userEvent.paste('one')
    await userEvent.keyboard('{Shift>}{Enter}{/Shift}')
    await userEvent.paste('two')
    expect(emitted().send).toBeUndefined()
    await userEvent.keyboard('{Enter}')
    expect(emitted().send).toHaveLength(1)
  })

  it('shows Stop while streaming and emits stop instead of send', async () => {
    const { emitted } = mount({ streaming: true })
    const stop = screen.getByRole('button', { name: 'Stop' })
    await userEvent.click(stop)
    expect(emitted().stop).toHaveLength(1)
    expect(emitted().send).toBeUndefined()
  })

  it('emits send while streaming when the composer has a follow-up draft', async () => {
    const { emitted } = mount({ streaming: true })
    await userEvent.type(screen.getByRole('textbox'), 'queue this')
    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(emitted().send).toHaveLength(1)
    expect(emitted().stop).toBeUndefined()
  })

  it('keeps the same Stop control as a draft is typed during a turn', async () => {
    const { emitted } = mount({ streaming: true })
    const stop = screen.getByRole('button', { name: 'Stop' })
    await userEvent.type(screen.getByRole('textbox'), 'stop')

    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
    expect(screen.getByRole('button', { name: 'Stop' })).toBe(stop)
    await userEvent.click(stop)

    expect(emitted().stop).toEqual([['button']])
    expect(emitted().send).toBeUndefined()
    expect(screen.getByRole('textbox')).toHaveTextContent('stop')
    expect(screen.getByRole('textbox')).toHaveFocus()
  })

  it('still queues a typed draft on Enter while running, even when it reads "stop"', async () => {
    const { emitted } = mount({ streaming: true })
    await userEvent.type(screen.getByRole('textbox'), 'stop{Enter}')

    expect(emitted().send).toEqual([['stop', []]])
    expect(emitted().stop).toBeUndefined()
  })

  it('shows a single Stop while running with an empty draft and no Stop when idle', async () => {
    const { rerender } = mount({ streaming: true })
    expect(screen.getAllByRole('button', { name: 'Stop' })).toHaveLength(1)
    expect(screen.queryByRole('button', { name: 'Send' })).toBeNull()

    await rerender({ streaming: false })
    await userEvent.type(screen.getByRole('textbox'), 'next')
    expect(screen.queryByRole('button', { name: 'Stop' })).toBeNull()
    expect(screen.getByRole('button', { name: 'Send' })).toBeEnabled()
  })

  it('keeps Stop available while a workflow reference is saving', async () => {
    const { emitted } = mount({ streaming: true, workflowSelecting: true })
    const stop = screen.getByRole('button', { name: 'Stop' })
    expect(stop).toBeEnabled()
    await userEvent.click(stop)
    expect(emitted().stop).toHaveLength(1)
  })

  it('shows Stop instead of a spinner while submitting and emits stop', async () => {
    const { emitted } = mount({ submitting: true })
    const stop = screen.getByRole('button', { name: 'Stop' })
    await userEvent.click(stop)
    expect(emitted().stop).toHaveLength(1)
    expect(emitted().send).toBeUndefined()
  })

  it('shows the Stop tooltip with the Esc shortcut while running', async () => {
    mount({ streaming: true })
    const stop = screen.getByRole('button', { name: 'Stop' })
    await userEvent.hover(stop)
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Stop Esc')
  })

  it('emits stop on Escape while running and ignores empty Enter', async () => {
    const { emitted } = mount({ submitting: true })
    const box = screen.getByRole('textbox')
    await userEvent.type(box, '{Enter}')
    expect(emitted().stop).toBeUndefined()
    expect(emitted().send).toBeUndefined()

    const repeatedEscapeEvent = new KeyboardEvent('keydown', {
      key: 'Escape',
      repeat: true,
      cancelable: true,
    })
    expect(consultEscapeOverride(repeatedEscapeEvent)).toBe(true)
    expect(repeatedEscapeEvent.defaultPrevented).toBe(true)
    expect(emitted().stop).toBeUndefined()

    await userEvent.type(box, '{Escape}')
    expect(emitted().stop).toHaveLength(1)
  })

  it.for(['Shift', 'Control', 'Alt', 'Meta'] as const)(
    'ignores %s+Escape while running and typing, so chords like the Chrome Task Manager shortcut do not stop the run',
    async (modifier) => {
      const { emitted } = mount({ streaming: true })
      const box = screen.getByRole('textbox')
      await userEvent.type(box, 'hello')

      await userEvent.keyboard(`{${modifier}>}{Escape}{/${modifier}}`)
      expect(emitted().stop).toBeUndefined()

      await userEvent.type(box, '{Escape}')
      expect(emitted().stop).toHaveLength(1)
    },
  )

  it('ignores a modified Escape dispatched through the registered override', () => {
    mount({ streaming: true })
    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      shiftKey: true,
      cancelable: true,
    })
    expect(consultEscapeOverride(event)).toBe(false)
    expect(event.defaultPrevented).toBe(false)
  })

  it('keeps focus in the composer after clicking Send and stops on Escape', async () => {
    useAgentComposerStore().setText('run this')
    const { rerender, emitted } = mount()

    await userEvent.click(screen.getByRole('button', { name: 'Send' }))
    expect(emitted().send).toHaveLength(1)

    useAgentComposerStore().setText('')
    await rerender({ streaming: true })
    expect(
      screen.queryByRole('button', { name: 'Send' }),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('textbox')).toHaveFocus()
    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      cancelable: true,
    })
    expect(consultEscapeOverride(event)).toBe(true)
    expect(emitted().stop).toHaveLength(1)
  })

  describe('when the browser rejects the caret restore on Send (Android IME)', () => {
    // Android keyboards can change the editor text before ProseMirror reads
    // it, so restoring the caret points past the end of a text node and the
    // browser throws IndexSizeError.
    function rejectCaretRestore(times: 'once' | 'always') {
      const reject = () => {
        throw new DOMException(
          "Failed to execute 'collapse' on 'Selection': The offset 10 is larger than the node's length (9).",
          'IndexSizeError',
        )
      }
      const collapse = vi.spyOn(Selection.prototype, 'collapse')
      if (times === 'once') collapse.mockImplementationOnce(reject)
      else collapse.mockImplementation(reject)
      onTestFinished(() => collapse.mockRestore())
      document.getSelection()?.removeAllRanges()
      return collapse
    }

    function promptText(textbox: HTMLElement): Text {
      const walker = document.createTreeWalker(textbox, NodeFilter.SHOW_TEXT)
      const text = walker.nextNode()
      assert(text instanceof Text)
      return text
    }

    it('still sends and keeps the composer editable', async () => {
      useAgentComposerStore().setText('run this')
      const { emitted } = mount()
      const collapse = rejectCaretRestore('always')

      await userEvent.click(screen.getByRole('button', { name: 'Send' }))

      expect(collapse).toHaveBeenCalled()
      expect(emitted().send).toEqual([['run this', []]])
      expect(screen.getByRole('textbox')).toHaveFocus()

      collapse.mockRestore()
      const text = promptText(screen.getByRole('textbox'))
      document.getSelection()?.collapse(text, text.length)
      await userEvent.keyboard(' now')
      await waitFor(() =>
        expect(useAgentComposerStore().draft).toBe('run this now'),
      )
    })

    it('sends the text on screen, not the text ProseMirror has not read yet', async () => {
      useAgentComposerStore().setText('run this')
      const { emitted } = mount()
      const textbox = screen.getByRole('textbox')
      const sendButton = screen.getByRole('button', { name: 'Send' })
      sendButton.focus()
      rejectCaretRestore('once')

      // The keyboard commits a character and the user taps Send before the
      // editor reads that change.
      const text = promptText(textbox)
      text.data = 'run this!'
      sendButton.dispatchEvent(
        new MouseEvent('click', { bubbles: true, cancelable: true }),
      )
      await nextTick()

      expect(emitted().send).toEqual([['run this!', []]])
      expect(textbox).toHaveFocus()
    })
  })

  it('stops the run on Escape after clicking Send without moving focus (Safari/Firefox)', async () => {
    // Safari and Firefox don't move focus onto a plain-clicked <button> the
    // way Chrome does, so simulate that by dispatching the click directly
    // instead of going through userEvent.click(), which always focuses the
    // element it clicks.
    useAgentComposerStore().setText('run this')
    const { rerender, emitted } = mount()

    const sendButton = screen.getByRole('button', { name: 'Send' })
    sendButton.dispatchEvent(
      new MouseEvent('click', { bubbles: true, cancelable: true }),
    )
    await nextTick()
    expect(emitted().send).toHaveLength(1)
    // oxlint-disable-next-line testing-library/no-node-access
    expect(document.activeElement).toBe(document.body)

    await rerender({ streaming: true })
    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      cancelable: true,
    })
    expect(consultEscapeOverride(event)).toBe(true)
    expect(emitted().stop).toHaveLength(1)
  })

  it.for([false, true])(
    'keeps composer commands idle while opening a chat with streaming=%s',
    async (streaming) => {
      useAgentComposerStore().setText('Keep this draft')
      const { emitted } = mount({ openingChat: true, streaming })
      const event = new KeyboardEvent('keydown', {
        key: 'Escape',
        cancelable: true,
      })

      expect(consultEscapeOverride(event)).toBe(false)
      const action = screen.getByRole('button', {
        name: streaming ? 'Stop' : 'Send',
      })
      expect(action).toBeDisabled()
      await userEvent.click(action)
      await userEvent.click(screen.getByRole('textbox'))
      await userEvent.keyboard('{Enter}{Escape}')

      expect(emitted().send).toBeUndefined()
      expect(emitted().stop).toBeUndefined()
      expect(useAgentComposerStore().draft).toBe('Keep this draft')
    },
  )

  it('does not stop the run on Escape once focus has left the composer entirely', async () => {
    const onStop = vi.fn()
    const Host = defineComponent({
      setup: () => () =>
        h('div', [
          h(Composer, { hasWorkflowTarget: true, streaming: true, onStop }),
          h('button', { type: 'button' }, 'Elsewhere on the page'),
        ]),
    })
    render(Host, {
      global: {
        plugins: [i18n],
      },
    })
    const box = screen.getByRole('textbox')
    await userEvent.click(box)
    await userEvent.click(
      screen.getByRole('button', { name: 'Elsewhere on the page' }),
    )
    const event = new KeyboardEvent('keydown', {
      key: 'Escape',
      cancelable: true,
    })
    expect(consultEscapeOverride(event)).toBe(false)
    expect(onStop).not.toHaveBeenCalled()
  })

  it('shows the Stop tooltip while submitting and stops on Escape while streaming', async () => {
    const submitting = mount({ submitting: true })
    await userEvent.hover(screen.getByRole('button', { name: 'Stop' }))
    expect(await screen.findByRole('tooltip')).toHaveTextContent('Stop Esc')
    submitting.unmount()

    const { emitted } = mount({ streaming: true })
    const box = screen.getByRole('textbox')
    await userEvent.type(box, '{Enter}')
    expect(emitted().send).toBeUndefined()
    expect(emitted().stop).toBeUndefined()
    await userEvent.type(box, '{Escape}')
    expect(emitted().stop).toHaveLength(1)
  })

  it('does not stop the run on Escape during IME composition', async () => {
    const { emitted } = mount({ streaming: true })
    const box = screen.getByRole('textbox')
    box.focus()
    const notCanceled = box.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Escape',
        isComposing: true,
        bubbles: true,
        cancelable: true,
      }),
    )
    expect(notCanceled).toBe(true)
    expect(emitted().stop).toBeUndefined()
  })

  function dispatchComposerEnter(init: KeyboardEventInit) {
    const pageKeydown = vi.fn()
    window.addEventListener('keydown', pageKeydown)
    onTestFinished(() => window.removeEventListener('keydown', pageKeydown))
    const box = screen.getByRole('textbox')
    box.focus()
    const notCanceled = box.dispatchEvent(
      new KeyboardEvent('keydown', {
        key: 'Enter',
        bubbles: true,
        cancelable: true,
        ...init,
      }),
    )
    return { pageKeydown, notCanceled }
  }

  it.for([
    { chord: 'Ctrl+Enter', init: { ctrlKey: true }, props: {} },
    { chord: 'Meta+Enter', init: { metaKey: true }, props: {} },
    {
      chord: 'Ctrl+Shift+Enter',
      init: { ctrlKey: true, shiftKey: true },
      props: {},
    },
    {
      chord: 'Ctrl+Enter while a chat is opening',
      init: { ctrlKey: true },
      props: { openingChat: true },
    },
  ])('keeps $chord away from page keybindings', ({ init, props }) => {
    mount(props)
    const { pageKeydown } = dispatchComposerEnter(init)
    expect(pageKeydown).not.toHaveBeenCalled()
  })

  it('keeps Ctrl+Enter during IME composition away from page keybindings without canceling it', () => {
    mount()
    const { pageKeydown, notCanceled } = dispatchComposerEnter({
      ctrlKey: true,
      isComposing: true,
    })
    expect(pageKeydown).not.toHaveBeenCalled()
    expect(notCanceled).toBe(true)
  })

  it('lets Escape close the mention list before it stops a run', async () => {
    const { emitted } = mount({
      streaming: true,
      getMentionNodes: () => [{ id: '2', title: 'KSampler' }],
    })
    const box = screen.getByRole('textbox')
    await userEvent.type(box, '@')
    expect(screen.getByRole('menu')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(emitted().stop).toBeUndefined()
    await userEvent.keyboard('{Escape}')
    expect(emitted().stop).toHaveLength(1)
  })

  async function mountRunningWithAttachment(onStop: () => void) {
    vi.useFakeTimers()
    const composer = ref<InstanceType<typeof Composer> | null>(null)
    const Host = defineComponent({
      setup: () => () =>
        h(Composer, {
          ref: composer,
          hasWorkflowTarget: true,
          streaming: true,
          onStop,
        }),
    })
    render(Host, { global: { plugins: [i18n] } })
    composer.value?.addAttachment({
      id: 'attachment-1',
      name: 'cat.png',
      ref: 'uploaded_cat.png',
      previewUrl: 'https://example.com/cat.png',
    })
    await nextTick()
    return {
      user: userEvent.setup({ advanceTimers: vi.advanceTimersByTimeAsync }),
      trigger: screen.getByRole('button', { name: 'Preview cat.png' }),
      previewed: () => screen.queryByRole('dialog', { name: 'cat.png' }),
    }
  }

  it('lets Escape close an attachment preview before it stops a run', async () => {
    const onStop = vi.fn()
    const { user, trigger, previewed } =
      await mountRunningWithAttachment(onStop)

    await user.click(screen.getByRole('textbox'))
    await user.hover(trigger)
    await vi.advanceTimersByTimeAsync(250)
    expect(previewed()).toBeVisible()

    await user.keyboard('{Escape}')
    expect(previewed()).toBeNull()
    expect(onStop).not.toHaveBeenCalled()

    await user.unhover(trigger)
    await vi.advanceTimersByTimeAsync(250)
    await user.hover(trigger)
    await vi.advanceTimersByTimeAsync(250)
    expect(previewed()).toBeVisible()
    await user.keyboard('{Escape}')
    expect(previewed()).toBeNull()
    expect(onStop).not.toHaveBeenCalled()

    await user.unhover(trigger)
    await vi.advanceTimersByTimeAsync(250)
    await user.click(screen.getByRole('textbox'))
    await user.keyboard('{Escape}')
    expect(onStop).toHaveBeenCalledTimes(1)
  })

  it('keeps an Escape that closed an attachment preview away from the page', async () => {
    const pageEscape = vi.fn()
    window.addEventListener('keydown', pageEscape)
    onTestFinished(() => window.removeEventListener('keydown', pageEscape))
    const onStop = vi.fn()
    const { user, trigger, previewed } =
      await mountRunningWithAttachment(onStop)

    await user.hover(trigger)
    await vi.advanceTimersByTimeAsync(250)
    expect(previewed()).toBeVisible()
    expect(trigger).not.toHaveFocus()
    expect(previewed()).not.toHaveFocus()

    await user.keyboard('{Escape}')
    expect(previewed()).toBeNull()
    expect(pageEscape).not.toHaveBeenCalled()
    expect(onStop).not.toHaveBeenCalled()

    await user.unhover(trigger)
    await vi.advanceTimersByTimeAsync(250)
    await user.keyboard('{Escape}')
    expect(pageEscape).toHaveBeenCalledTimes(1)
  })

  it('keeps handled Escapes inside the composer and lets idle Escape bubble', async () => {
    const parentKeydown = vi.fn<(event: KeyboardEvent) => void>()
    const escapesSeenByParent = () =>
      parentKeydown.mock.calls.filter(([event]) => event.key === 'Escape')
        .length
    const onStop = vi.fn()
    const mentionNodes = [{ id: '2', title: 'KSampler' }]
    const streaming = ref(true)
    const Host = defineComponent({
      setup: () => () =>
        h('div', { onKeydown: parentKeydown }, [
          h(Composer, {
            hasWorkflowTarget: true,
            streaming: streaming.value,
            getMentionNodes: () => mentionNodes,
            onStop,
          }),
        ]),
    })
    render(Host, {
      global: {
        plugins: [i18n],
      },
    })
    const box = screen.getByRole('textbox')

    await userEvent.type(box, '@')
    expect(screen.getByRole('menu')).toBeInTheDocument()
    await userEvent.keyboard('{Escape}')
    expect(screen.queryByRole('menu')).not.toBeInTheDocument()
    expect(onStop).not.toHaveBeenCalled()
    expect(escapesSeenByParent()).toBe(0)

    await userEvent.keyboard('{Escape}')
    expect(onStop).toHaveBeenCalledTimes(1)
    expect(escapesSeenByParent()).toBe(0)

    streaming.value = false
    await nextTick()
    await userEvent.keyboard('{Escape}')
    expect(onStop).toHaveBeenCalledTimes(1)
    expect(escapesSeenByParent()).toBe(1)
  })

  describe('run permissions popover', () => {
    beforeEach(() => {
      localStorage.clear()
      vi.mocked(api.fetchApi).mockReset()
      vi.mocked(api.fetchApi).mockImplementation(async () =>
        jsonResponse(404, { error: 'not found' }),
      )
    })

    it('opens from the mode control with the ask mode selected by default', async () => {
      mount()

      await userEvent.click(screen.getByRole('button', { name: 'Ask' }))

      expect(
        await screen.findByText('Choose when the agent needs your consent'),
      ).toBeInTheDocument()
      expect(
        screen.getByRole('menuitemradio', {
          name: /Ask before a workflow runs/,
        }),
      ).toBeChecked()
      expect(screen.getAllByRole('menuitemradio')).toHaveLength(2)
      expect(
        screen.queryByRole('menuitemradio', { name: /Auto-run with limits/ }),
      ).not.toBeInTheDocument()

      const menu = screen.getByRole('menu')
      expect(within(menu).queryAllByRole('button')).toHaveLength(0)
      expect(menu).toHaveAccessibleDescription(
        'Choose when the agent needs your consent',
      )
      expect(menu).not.toContainElement(screen.getByRole('status'))
    })

    it('applies the picked mode without a separate save step', async () => {
      telemetry.trackAgentRunModeChanged.mockClear()
      mount()
      const store = useAgentRunModeStore()

      await userEvent.click(screen.getByRole('button', { name: 'Ask' }))
      await userEvent.click(
        await screen.findByRole('menuitemradio', {
          name: /Auto-run without approval/,
        }),
      )
      await vi.waitFor(() => expect(store.mode).toBe('auto'))
      await nextTick()

      expect(
        screen.queryByText('Choose when the agent needs your consent'),
      ).toBeNull()
      expect(
        await screen.findByRole('button', { name: 'Auto' }),
      ).toBeInTheDocument()
      expect(store.creditLimit).toBeNull()
      expect(
        telemetry.trackAgentRunModeChanged,
      ).toHaveBeenCalledExactlyOnceWith({
        from: 'ask_approval',
        to: 'auto',
      })
    })

    it('rewrites the active mode when it is picked again', async () => {
      mount()

      await userEvent.click(screen.getByRole('button', { name: 'Ask' }))
      await userEvent.click(
        await screen.findByRole('menuitemradio', {
          name: /Ask before a workflow runs/,
        }),
      )

      expect(
        screen.queryByText('Choose when the agent needs your consent'),
      ).toBeNull()
      expect(
        vi
          .mocked(api.fetchApi)
          .mock.calls.filter(([, init]) => init?.method === 'PUT'),
      ).toHaveLength(1)
      expect(useAgentRunModeStore().mode).toBe('ask_approval')
    })

    it('keeps the popover open on the unchanged mode when the save fails', async () => {
      telemetry.trackAgentRunModeChanged.mockClear()
      fetchApi.mockResolvedValueOnce(jsonResponse(500, { error: 'failed' }))
      mount()

      await userEvent.click(screen.getByRole('button', { name: 'Ask' }))
      await userEvent.click(
        await screen.findByRole('menuitemradio', {
          name: /Auto-run without approval/,
        }),
      )

      expect(
        await screen.findByText('Choose when the agent needs your consent'),
      ).toBeInTheDocument()
      expect(useAgentRunModeStore().mode).toBe('ask_approval')
      await vi.waitFor(() =>
        expect(
          screen.getByRole('menuitemradio', {
            name: /Ask before a workflow runs/,
          }),
        ).toBeChecked(),
      )
      expect(screen.getByRole('status')).toBeEmptyDOMElement()
      expect(useToast().toasts).toContainEqual(
        expect.objectContaining({
          kind: 'error',
          title: i18n.global.t('agent.runModeSaveFailed'),
        }),
      )
      expect(telemetry.trackAgentRunModeChanged).not.toHaveBeenCalled()
    })

    it('blocks a second pick while the write is in flight', async () => {
      let resolvePut!: (response: Response) => void
      vi.mocked(api.fetchApi).mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          resolvePut = resolve
        }),
      )
      mount()
      const store = useAgentRunModeStore()

      await userEvent.click(screen.getByRole('button', { name: 'Ask' }))
      await userEvent.click(
        await screen.findByRole('menuitemradio', {
          name: /Auto-run without approval/,
        }),
      )

      const ask = screen.getByRole('menuitemradio', {
        name: /Ask before a workflow runs/,
      })
      const auto = screen.getByRole('menuitemradio', {
        name: /Auto-run without approval/,
      })
      expect(screen.getByRole('status')).toHaveTextContent('Saving')
      expect(ask).toHaveAttribute('aria-disabled', 'true')
      expect(auto).toHaveAttribute('aria-disabled', 'true')
      expect(auto).toHaveAttribute('aria-busy', 'true')
      expect(ask).not.toHaveAttribute('aria-busy')
      expect(ask).toBeChecked()
      await userEvent.click(ask)
      expect(api.fetchApi).toHaveBeenCalledTimes(1)

      resolvePut(jsonResponse(200, { mode: 'auto', credit_limit: null }))
      await vi.waitFor(() => expect(store.mode).toBe('auto'))
      expect(api.fetchApi).toHaveBeenCalledTimes(1)
      expect(
        screen.queryByText('Choose when the agent needs your consent'),
      ).toBeNull()
    })

    it('takes a retry after a failed save', async () => {
      vi.mocked(api.fetchApi).mockResolvedValueOnce(
        jsonResponse(500, { error: 'failed' }),
      )
      mount()
      const store = useAgentRunModeStore()

      await userEvent.click(screen.getByRole('button', { name: 'Ask' }))
      const auto = await screen.findByRole('menuitemradio', {
        name: /Auto-run without approval/,
      })
      await userEvent.click(auto)
      await vi.waitFor(() => expect(auto).not.toHaveAttribute('aria-disabled'))

      await userEvent.click(auto)
      await vi.waitFor(() => expect(store.mode).toBe('auto'))
      expect(api.fetchApi).toHaveBeenCalledTimes(2)
    })

    it('commits the focused mode on Enter', async () => {
      mount()
      const store = useAgentRunModeStore()

      await userEvent.click(screen.getByRole('button', { name: 'Ask' }))
      await screen.findByRole('menu')
      screen
        .getByRole('menuitemradio', {
          name: /Auto-run without approval/,
        })
        .focus()
      await userEvent.keyboard('{Enter}')

      await vi.waitFor(() => expect(store.mode).toBe('auto'))
    })

    it('keeps a re-picked mode when a slower load disagrees', async () => {
      let resolveGet!: (response: Response) => void
      const pendingGet = new Promise<Response>((resolve) => {
        resolveGet = resolve
      })
      vi.mocked(api.fetchApi).mockImplementation(async (_route, init) =>
        init?.method === 'PUT'
          ? jsonResponse(200, { mode: 'auto', credit_limit: null })
          : pendingGet,
      )
      localStorage.setItem(
        StorageKeys.agentRunModePreference('personal'),
        JSON.stringify({ mode: 'auto', credit_limit: null }),
      )
      mount()
      const store = useAgentRunModeStore()
      const load = store.load()

      await userEvent.click(screen.getByRole('button', { name: 'Auto' }))
      await userEvent.click(
        await screen.findByRole('menuitemradio', {
          name: /Auto-run without approval/,
        }),
      )
      resolveGet(
        jsonResponse(200, { mode: 'ask_approval', credit_limit: null }),
      )
      await load

      expect(store.mode).toBe('auto')
    })

    it('keeps unlimited auto mode distinct from limited auto mode', async () => {
      const store = useAgentRunModeStore()
      await store.save('auto', null)

      mount()

      expect(screen.getByRole('button', { name: 'Auto' })).toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Auto (limited)' }),
      ).not.toBeInTheDocument()
    })

    it.for([
      ['ask_approval', 'Ask', 'Ask for permission'],
      ['auto', 'Auto', 'Run workflow without permission'],
      ['auto_limited', 'Auto (limited)', 'Ask when credit limit is reached'],
    ] as const)(
      'shows the %s mode tooltip copy',
      async ([mode, triggerName, tooltipCopy]) => {
        await useAgentRunModeStore().save(
          mode,
          mode === 'auto_limited' ? 450 : null,
        )
        mount()

        await userEvent.hover(screen.getByRole('button', { name: triggerName }))
        expect(await screen.findByRole('tooltip')).toHaveTextContent(
          tooltipCopy,
        )
      },
    )

    it('leaves a menu reopened during the write open once it settles', async () => {
      let resolvePut!: (response: Response) => void
      vi.mocked(api.fetchApi).mockReturnValueOnce(
        new Promise<Response>((resolve) => {
          resolvePut = resolve
        }),
      )
      mount()
      const store = useAgentRunModeStore()

      await userEvent.click(screen.getByRole('button', { name: 'Ask' }))
      await userEvent.click(
        await screen.findByRole('menuitemradio', {
          name: /Auto-run without approval/,
        }),
      )
      await userEvent.keyboard('{Escape}')
      await waitFor(() =>
        expect(
          screen.queryByText('Choose when the agent needs your consent'),
        ).toBeNull(),
      )

      await userEvent.click(screen.getByRole('button', { name: 'Ask' }))
      expect(
        await screen.findByText('Choose when the agent needs your consent'),
      ).toBeInTheDocument()

      resolvePut(jsonResponse(200, { mode: 'auto', credit_limit: null }))
      await vi.waitFor(() => expect(store.mode).toBe('auto'))
      await nextTick()

      expect(
        screen.getByText('Choose when the agent needs your consent'),
      ).toBeInTheDocument()
    })

    it('reopens on the mode saved by the previous choice', async () => {
      mount()
      const store = useAgentRunModeStore()

      await userEvent.click(screen.getByRole('button', { name: 'Ask' }))
      await userEvent.click(
        await screen.findByRole('menuitemradio', {
          name: /Auto-run without approval/,
        }),
      )
      await vi.waitFor(() => expect(store.mode).toBe('auto'))

      await userEvent.click(await screen.findByRole('button', { name: 'Auto' }))
      expect(
        await screen.findByRole('menuitemradio', {
          name: /Auto-run without approval/,
        }),
      ).toBeChecked()
    })
  })

  describe('typed @ mention', () => {
    const NODES = [
      { id: '5', title: 'KSampler' },
      { id: '7', title: 'KSampler' },
      { id: '9', title: 'VAE Decode' },
    ]

    async function openReferenceRoot(text = '@') {
      await userEvent.click(screen.getByRole('textbox'))
      await userEvent.paste(text)
      return screen.getByRole('menu', { name: 'Add to prompt' })
    }

    async function openReferenceSection(
      section: 'Nodes' | 'Workflows',
      text = '@',
    ) {
      const menu = await openReferenceRoot()
      await userEvent.click(
        within(menu).getByRole('menuitem', { name: section }),
      )
      if (text !== '@') await userEvent.paste(text.slice(1))
      return screen.getByRole('menu', { name: 'Add to prompt' })
    }

    it('opens a Reference menu with only Nodes and Workflows at the root', async () => {
      mount({
        getMentionNodes: () => NODES,
        availableWorkflows: [{ id: 'wf-water', name: 'Water world' }],
        canOpenAssets: true,
      })

      const menu = await openReferenceRoot()

      expect(within(menu).getByText('Reference')).toBeVisible()
      expect(
        within(menu)
          .getAllByRole('menuitem')
          .map((item) => item.textContent.trim()),
      ).toEqual(['Nodes', 'Workflows'])
      expect(within(menu).queryByText('KSampler')).toBeNull()
      expect(within(menu).queryByText('Water world')).toBeNull()
      expect(within(menu).queryByText('Add from assets panel')).toBeNull()
    })

    it('opens the Nodes submenu and lists matching nodes alphabetically', async () => {
      const mentionNodes = [
        { id: '3', title: 'VAE Decode' },
        { id: '1', title: 'Alpha' },
        { id: '2', title: 'KSampler' },
      ]
      mount({ getMentionNodes: () => mentionNodes })

      const menu = await openReferenceSection('Nodes')

      expect(
        within(menu)
          .getAllByRole('menuitem')
          .map((item) => item.textContent.trim()),
      ).toEqual(['Back', 'Alpha', 'KSampler', 'VAE Decode'])
      expect(mentionNodes.map(({ title }) => title)).toEqual([
        'VAE Decode',
        'Alpha',
        'KSampler',
      ])
    })

    it('loads current nodes when entering or re-entering the Nodes submenu', async () => {
      const nodes = ref<typeof NODES>([])
      mount({ getMentionNodes: () => nodes.value })
      await openReferenceRoot()

      nodes.value = [NODES[0]]
      await userEvent.click(screen.getByRole('menuitem', { name: 'Nodes' }))
      expect(screen.getByRole('menuitem', { name: 'KSampler' })).toBeVisible()

      await userEvent.click(screen.getByRole('menuitem', { name: 'Back' }))
      nodes.value = [NODES[2]]
      await userEvent.click(screen.getByRole('menuitem', { name: 'Nodes' }))
      expect(screen.getByRole('menuitem', { name: 'VAE Decode' })).toBeVisible()
      expect(screen.queryByRole('menuitem', { name: 'KSampler' })).toBeNull()
      expect(useAgentComposerStore().draft).toBe('@')
    })

    it('filters current nodes after the graph changes with the submenu open', async () => {
      const nodes = ref([NODES[0]])
      const { emitted } = mount({ getMentionNodes: () => nodes.value })
      await openReferenceSection('Nodes')

      nodes.value = [NODES[2]]
      await userEvent.click(screen.getByRole('textbox'))
      await userEvent.paste('vae')

      expect(screen.getByRole('menuitem', { name: 'VAE Decode' })).toBeVisible()
      expect(screen.queryByRole('menuitem', { name: 'KSampler' })).toBeNull()
      expect(useAgentComposerStore().draft).toBe('@vae')
      await userEvent.keyboard('{Enter}')
      expect(emitted().mentionPick).toEqual([[NODES[2]]])
      expect(emitted().send).toBeUndefined()
    })

    it.for<{
      event: string
      act: (graph: ShallowRef<LGraph>, node: LGraphNode) => void
      labels: string[]
    }>([
      {
        event: 'adding a node',
        act: (graph) => graph.value.add(new LGraphNode('Alpha')),
        labels: ['Back', 'Alpha', 'KSampler'],
      },
      {
        event: 'renaming a node',
        act: (_graph, node) => {
          node.title = 'Alpha'
        },
        labels: ['Back', 'Alpha'],
      },
      {
        event: 'removing a node',
        act: (graph, node) => graph.value.remove(node),
        labels: ['Back'],
      },
      {
        event: 'replacing the viewed graph',
        act: (graph) => {
          const replacement = new LGraph()
          replacement.add(new LGraphNode('VAE Decode'))
          graph.value = replacement
        },
        labels: ['Back', 'VAE Decode'],
      },
    ])(
      'updates the open Nodes submenu after $event without typing',
      async ({ act, labels }) => {
        const graph = shallowRef(new LGraph())
        const node = new LGraphNode('KSampler')
        graph.value.add(node)
        const { emitted } = mount({
          getMentionNodes: () =>
            graph.value.nodes.map((item) => ({
              id: String(item.id),
              title: item.title,
            })),
        })
        await openReferenceSection('Nodes')
        expect(screen.getByRole('menuitem', { name: 'KSampler' })).toBeVisible()

        act(graph, node)

        await waitFor(() =>
          expect(
            within(screen.getByRole('menu', { name: 'Add to prompt' }))
              .getAllByRole('menuitem')
              .map((item) => item.textContent.trim()),
          ).toEqual(labels),
        )
        expect(useAgentComposerStore().draft).toBe('@')
        expect(emitted().mentionPick).toBeUndefined()
        expect(emitted().send).toBeUndefined()
      },
    )

    it('emphasizes the active node on the canvas for pointer and keyboard browsing', async () => {
      mount({ getMentionNodes: () => NODES })
      const emphasized = () =>
        NODES.filter(({ id }) => isNodeEmphasized(undefined, toNodeId(id)))
      const menu = await openReferenceSection('Nodes')

      expect(emphasized()).toEqual([])

      await userEvent.keyboard('{ArrowDown}')
      expect(emphasized()).toEqual([NODES[0]])

      await userEvent.keyboard('{ArrowDown}')
      expect(emphasized()).toEqual([NODES[1]])

      await userEvent.hover(
        within(menu).getByRole('menuitem', { name: 'Back' }),
      )
      expect(emphasized()).toEqual([])

      await userEvent.hover(
        within(menu).getByRole('menuitem', { name: 'VAE Decode' }),
      )
      expect(emphasized()).toEqual([NODES[2]])

      await userEvent.keyboard('{Escape}')
      expect(emphasized()).toEqual([])
    })

    it('stops emphasizing the node when the composer unmounts', async () => {
      const { unmount } = mount({ getMentionNodes: () => NODES })
      await openReferenceSection('Nodes')

      await userEvent.keyboard('{ArrowDown}')
      expect(isNodeEmphasized(undefined, toNodeId(NODES[0].id))).toBe(true)

      unmount()

      expect(isNodeEmphasized(undefined, toNodeId(NODES[0].id))).toBe(false)
    })

    // Re-picking a staged node is a no-op, so it drops out of the list.
    it('hides nodes already in the basket', async () => {
      mount({
        getMentionNodes: () => NODES,
        selectionTags: [NODES[0]],
      })

      const menu = await openReferenceSection('Nodes')

      const labels = within(menu)
        .getAllByRole('menuitem')
        .map((item) => item.textContent.trim())
      expect(labels).not.toContain(NODES[0].title)
      expect(labels).toEqual(['Back', 'KSampler #7', 'VAE Decode'])
    })

    it('keeps disambiguating a staged node against its graph twin', async () => {
      const twin = { id: '11', title: NODES[0].title }
      const store = useAgentComposerStore()
      store.setNodeScope('workflow-a')
      store.setNodes([NODES[0]])
      mount({
        getMentionNodes: () => [...NODES, twin],
        selectionTags: [NODES[0]],
      })

      await openReferenceSection('Nodes')

      expect(screen.getByTestId('node-reference-chip')).toHaveTextContent(
        'KSampler #5',
      )
      expect(
        screen.queryByTestId('composer-node-section'),
      ).not.toBeInTheDocument()
    })

    it('keeps type-to-filter behavior inside the selected reference type', async () => {
      const { emitted } = mount({ getMentionNodes: () => NODES })

      const menu = await openReferenceSection('Nodes', '@vae de')
      expect(within(menu).getAllByRole('menuitem')).toHaveLength(2)
      expect(
        within(menu).getByRole('menuitem', { name: 'VAE Decode' }),
      ).toHaveAttribute('data-active', 'true')

      await userEvent.keyboard('{Enter}')
      expect(emitted().mentionPick[0]).toEqual([NODES[2]])
      expect(emitted().send).toBeUndefined()
      expect(useAgentComposerStore().draft).toBe('')
    })

    it('navigates categories and submenu items with the keyboard', async () => {
      const workflow = { id: 'wf-water', name: 'Water world' }
      const { emitted, selectWorkflowReference } = mount({
        availableWorkflows: [workflow],
      })

      const root = await openReferenceRoot()
      const categories = within(root).getAllByRole('menuitem')
      expect(categories[0]).toHaveAttribute('data-active', 'true')
      await userEvent.keyboard('{ArrowDown}')
      expect(categories[1]).toHaveAttribute('data-active', 'true')
      await userEvent.keyboard('{Enter}')

      const submenu = screen.getByRole('menu', { name: 'Add to prompt' })
      expect(
        within(submenu).getByRole('menuitem', { name: 'Back' }),
      ).toHaveAttribute('data-active', 'true')
      await userEvent.keyboard('{ArrowDown}{Tab}')

      expect(selectWorkflowReference).toHaveBeenCalledWith(workflow)
      expect(emitted().send).toBeUndefined()
    })

    it('stages an eligible workflow from the Workflows submenu', async () => {
      const workflow = { id: 'wf-water', name: 'Water world' }
      const { selectWorkflowReference } = mount({
        availableWorkflows: [
          { id: 'wf-edit', name: 'Editable workflow' },
          workflow,
        ],
        editableWorkflowId: 'wf-edit',
      })

      const menu = await openReferenceSection('Workflows', '@water')
      await userEvent.click(
        within(menu).getByRole('menuitem', { name: 'Water world' }),
      )

      expect(selectWorkflowReference).toHaveBeenCalledWith(workflow)
      expect(useAgentComposerStore().draft).toBe(' ')
    })

    it('requests fresh workflow candidates when @ enters Workflows', async () => {
      const { emitted } = mount()

      await openReferenceSection('Workflows')

      expect(emitted().requestWorkflowReferences).toHaveLength(1)
    })

    it('reopens at the root after closing a filtered workflow submenu', async () => {
      const { emitted } = mount({
        getMentionNodes: () => NODES,
        availableWorkflows: [{ id: 'wf-water', name: 'Water world' }],
      })
      await openReferenceSection('Workflows', '@water')
      await userEvent.keyboard('{Escape}')
      expect(screen.queryByRole('menu')).toBeNull()

      await userEvent.clear(screen.getByRole('textbox'))
      await userEvent.paste('@')
      await userEvent.keyboard('{Enter}')
      expect(screen.getByRole('menuitem', { name: 'VAE Decode' })).toBeVisible()
      await userEvent.keyboard('{ArrowDown}{Enter}')
      expect(emitted().mentionPick).toEqual([[NODES[0]]])
    })

    it('keeps a failed workflow mention retryable and consumes it only on success', async () => {
      const selectWorkflowReference = vi
        .fn(async (): Promise<WorkflowReferenceMetadata | undefined> => ({
          id: 'saved-scratch',
          name: 'Scratch',
        }))
        .mockResolvedValueOnce(undefined)
      mount({
        availableWorkflows: [{ tabPath: 'scratch.json', name: 'Scratch' }],
        selectWorkflowReference,
      })
      await openReferenceSection('Workflows', '@scratch')
      await userEvent.keyboard('{Enter}')
      expect(useAgentComposerStore().draft).toBe('@scratch')
      expect(
        screen.getByRole('menuitem', { name: /^Scratch\s*Unsaved$/ }),
      ).toBeVisible()

      await userEvent.keyboard('{Enter}')
      expect(selectWorkflowReference).toHaveBeenCalledTimes(2)
      expect(useAgentComposerStore().draft).toBe(' ')
      expect(screen.queryByRole('menu')).toBeNull()
    })

    it.for(['', ' after'])(
      'places the caret after one real space following a chip with suffix "%s"',
      async (suffix) => {
        mount({ availableWorkflows: [{ id: 'wf-water', name: 'Water world' }] })
        const textbox = screen.getByRole('textbox')
        await userEvent.click(textbox)
        await userEvent.paste(`Before @${suffix}`)
        await userEvent.pointer({
          keys: '[MouseLeft]',
          target: textbox,
          offset: 'Before @'.length,
        })
        await userEvent.click(
          screen.getByRole('menuitem', { name: 'Workflows' }),
        )
        await userEvent.keyboard('{ArrowDown}{Enter}')
        expect(useAgentComposerStore().draft).toBe(
          `Before  ${suffix.trimStart()}`,
        )
        await userEvent.paste('next ')
        expect(useAgentComposerStore().draft).toBe(
          `Before  next ${suffix.trimStart()}`,
        )
        expect(textbox).toHaveTextContent(
          `Before Water world next ${suffix.trimStart()}`.trim(),
        )
      },
    )

    it('removes the chosen mention while retaining the text on both sides', async () => {
      const { selectWorkflowReference } = mount({
        availableWorkflows: [{ id: 'wf-water', name: 'Water world' }],
      })
      const textbox = screen.getByRole('textbox')
      await userEvent.click(textbox)
      await userEvent.paste('Compare @ with target')
      await userEvent.pointer({
        keys: '[MouseLeft]',
        target: textbox,
        offset: 'Compare @'.length,
      })
      await userEvent.click(screen.getByRole('menuitem', { name: 'Workflows' }))
      await userEvent.keyboard('{ArrowDown}{Enter}')

      expect(selectWorkflowReference).toHaveBeenCalledWith({
        id: 'wf-water',
        name: 'Water world',
      })
      expect(useAgentComposerStore().draft).toBe('Compare  with target')
      expect(textbox).toHaveTextContent('Compare Water world with target')
      expect(screen.queryByRole('menu')).toBeNull()
    })

    it('returns from a reference submenu to the root menu', async () => {
      mount({ getMentionNodes: () => NODES })
      const menu = await openReferenceSection('Nodes')

      await userEvent.click(
        within(menu).getByRole('menuitem', { name: 'Back' }),
      )

      const root = screen.getByRole('menu', { name: 'Add to prompt' })
      expect(within(root).getByText('Reference')).toBeVisible()
      expect(
        within(root).getByRole('menuitem', { name: 'Nodes' }),
      ).toBeVisible()
      expect(
        within(root).getByRole('menuitem', { name: 'Workflows' }),
      ).toBeVisible()
    })

    it('includes selected workflow references in the send snapshot', async () => {
      const references = [
        { id: 'wf-water', name: 'Water world', textOffset: 0 },
      ]
      useAgentComposerStore().setText('use this workflow')
      const { emitted } = mount({ workflowReferences: references })

      await userEvent.click(screen.getByRole('button', { name: 'Send' }))

      expect(emitted().send[0]).toEqual(['use this workflow', [], references])
    })

    it('keeps spaces next to boundary chips when trimming a sent prompt', async () => {
      useAgentComposerStore().setText('  Copy  into  ')
      const { emitted } = mount({
        workflowReferences: [
          { id: 'a', name: 'A', textOffset: 7 },
          { id: 'b', name: 'B', textOffset: 13 },
        ],
      })

      await userEvent.click(screen.getByRole('button', { name: 'Send' }))

      expect(emitted().send[0]).toEqual([
        'Copy  into ',
        [],
        [
          { id: 'a', name: 'A', textOffset: 5 },
          { id: 'b', name: 'B', textOffset: 11 },
        ],
      ])
    })

    it('excludes only the referenced id when node titles match', async () => {
      mount({ selectionTags: [NODES[0]], getMentionNodes: () => NODES })

      const menu = await openReferenceSection('Nodes')

      expect(within(menu).queryByText('#5')).not.toBeInTheDocument()
      expect(within(menu).getByText('#7')).toBeInTheDocument()
      expect(within(menu).getByText('VAE Decode')).toBeInTheDocument()
    })

    it('keeps a duplicate-title id visible when filtering by id', async () => {
      mount({ getMentionNodes: () => NODES })

      const menu = await openReferenceSection('Nodes', '@5')

      expect(within(menu).getAllByRole('menuitem')).toHaveLength(2)
      expect(within(menu).getByText('#5')).toBeInTheDocument()
    })

    it('closes on Escape so Enter sends normally', async () => {
      const { emitted } = mount({ getMentionNodes: () => NODES })
      const box = screen.getByRole('textbox')

      await userEvent.click(box)
      await userEvent.paste('hi @k')
      expect(screen.getByRole('menu')).toBeInTheDocument()

      await userEvent.keyboard('{Escape}')
      expect(screen.queryByRole('menu')).toBeNull()

      await userEvent.keyboard('{Enter}')
      expect(emitted().send[0]).toEqual(['hi @k', []])
    })

    it('ignores an @ inside a word', async () => {
      mount({ getMentionNodes: () => NODES })

      await userEvent.click(screen.getByRole('textbox'))
      await userEvent.paste('email@k')
      expect(screen.queryByRole('menu')).toBeNull()
    })

    it('lets Shift+Enter insert a newline instead of picking', async () => {
      const { emitted } = mount({ getMentionNodes: () => NODES })
      const box = screen.getByRole('textbox')

      await userEvent.click(box)
      await userEvent.paste('@k')
      expect(screen.getByRole('menu')).toBeInTheDocument()

      await userEvent.keyboard('{Shift>}{Enter}{/Shift}')
      expect(emitted().mentionPick).toBeUndefined()
      expect(emitted().send).toBeUndefined()
      expect(useAgentComposerStore().draft).toBe('@k\n')
      expect(screen.queryByRole('menu')).toBeNull()
    })

    it('closes when the caret moves out of the token', async () => {
      mount({ getMentionNodes: () => NODES })
      const box = screen.getByRole('textbox')

      await userEvent.click(box)
      await userEvent.paste('@k')
      expect(screen.getByRole('menu')).toBeInTheDocument()

      const selection = window.getSelection()
      selection?.selectAllChildren(box)
      selection?.collapseToStart()
      document.dispatchEvent(new Event('selectionchange'))
      await waitFor(() => expect(screen.queryByRole('menu')).toBeNull())
    })
  })

  it('restores the typed draft after unmount and remount', async () => {
    const first = mount()
    await userEvent.click(screen.getByRole('textbox'))
    await userEvent.paste('keep me')
    first.unmount()

    mount()
    expect(useAgentComposerStore().draft).toBe('keep me')
  })

  async function openAddMenu() {
    await userEvent.click(screen.getByRole('button', { name: 'Add to prompt' }))
    // Anchor on the entry that is always present, so the absence assertions
    // below cannot pass against a menu that never opened.
    return screen.findByRole('menuitem', { name: 'Nodes' })
  }

  it('separates node and workflow references in the add menu', async () => {
    mount()

    await openAddMenu()

    expect(screen.getByRole('menuitem', { name: 'Nodes' })).toBeVisible()
    expect(screen.getByRole('menuitem', { name: 'Workflows' })).toBeVisible()
  })

  it('returns from the workflow submenu to the reference menu', async () => {
    mount()

    await openAddMenu()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Workflows' }))
    await userEvent.click(await screen.findByRole('menuitem', { name: 'Back' }))

    expect(screen.getByRole('menuitem', { name: 'Nodes' })).toBeVisible()
    expect(screen.getByRole('menuitem', { name: 'Workflows' })).toBeVisible()
  })

  it('requests fresh workflow candidates when + opens Workflows', async () => {
    const { emitted } = mount()

    await openAddMenu()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Workflows' }))

    expect(emitted().requestWorkflowReferences).toHaveLength(1)
  })

  it('lists only eligible workflows and selects the chosen reference', async () => {
    const { selectWorkflowReference } = mount({
      availableWorkflows: [
        { id: 'wf-edit', name: 'Editable workflow' },
        { id: 'wf-selected', name: 'Already selected' },
        { id: 'wf-eligible', name: 'Water world' },
      ],
      workflowReferences: [
        { id: 'wf-selected', name: 'Already selected', textOffset: 0 },
      ],
      editableWorkflowId: 'wf-edit',
    })

    await openAddMenu()
    await userEvent.click(screen.getByRole('menuitem', { name: 'Workflows' }))

    expect(
      screen.queryByRole('menuitem', { name: 'Editable workflow' }),
    ).toBeNull()
    expect(
      screen.queryByRole('menuitem', { name: 'Already selected' }),
    ).toBeNull()
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Water world' }),
    )

    expect(selectWorkflowReference.mock.calls).toEqual([
      [{ id: 'wf-eligible', name: 'Water world' }],
    ])
  })

  it('preserves typing done while a reference selection is saving', async () => {
    let resolve: (
      saved: WorkflowReferenceMetadata | undefined,
    ) => void = () => {}
    const promise = new Promise<WorkflowReferenceMetadata | undefined>(
      (done) => {
        resolve = done
      },
    )
    mount({
      availableWorkflows: [{ tabPath: 'scratch.json', name: 'Scratch' }],
      selectWorkflowReference: () => promise,
    })
    const textbox = screen.getByRole('textbox')
    await userEvent.click(textbox)
    await userEvent.paste('Compare @')
    await userEvent.click(screen.getByRole('menuitem', { name: 'Workflows' }))
    await userEvent.click(
      screen.getByRole('menuitem', { name: /^Scratch\s*Unsaved$/ }),
    )
    await userEvent.paste(' more detail')
    resolve({ id: 'saved-scratch', name: 'Scratch' })
    await promise
    await nextTick()
    expect(useAgentComposerStore().draft).toBe('Compare  more detail')
    expect(textbox).toHaveTextContent('Compare Scratch more detail')
  })

  it.for(['pointer', 'Enter', 'Space'])(
    'opens a staged workflow with %s without consuming the draft',
    async (interaction) => {
      const store = useAgentComposerStore()
      store.setText('Keep this prompt')
      store.setNodeScope('workflow-a')
      store.setNodes([{ id: '5', title: 'KSampler' }])
      const { emitted } = mount({
        workflowReferences: [
          { id: 'wf-1', name: 'Water world', textOffset: 0 },
        ],
        selectionTags: [{ id: '5', title: 'KSampler' }],
      })
      const chip = screen.getByRole('button', { name: 'Open Water world' })
      if (interaction === 'pointer') await userEvent.click(chip)
      else {
        chip.focus()
        await userEvent.keyboard(interaction === 'Enter' ? '{Enter}' : ' ')
      }

      expect(emitted().openReferenceWorkflow).toEqual([['wf-1', 'Water world']])
      expect(emitted().removeWorkflowReference).toBeUndefined()
      expect(emitted().send).toBeUndefined()
      expect(store.draft).toBe('Keep this prompt ')
      expect(store.nodes).toEqual([{ id: '5', title: 'KSampler' }])
      expect(screen.getByTestId('node-reference-chip')).toHaveTextContent(
        'KSampler #5',
      )
    },
  )

  it('preserves unavailable references while editing and permits their removal', async () => {
    useAgentComposerStore().setText('Keep this prompt')
    const { emitted } = mount({
      workflowReferences: [
        { id: 'missing', name: 'Missing', textOffset: 16, unavailable: true },
      ],
    })
    const chip = screen.getByRole('button', { name: 'Missing (unavailable)' })
    expect(chip).toHaveAttribute('aria-disabled', 'true')
    expect(chip).toHaveAttribute(
      'aria-description',
      i18n.global.t('agent.workflowReferenceUnavailableReason'),
    )
    await userEvent.click(chip)
    await userEvent.keyboard('{Enter} ')
    expect(emitted().openReferenceWorkflow).toBeUndefined()
    expect(useAgentComposerStore().workflowReferences).toEqual([
      { id: 'missing', name: 'Missing', textOffset: 16, unavailable: true },
    ])
    await userEvent.click(
      screen.getByRole('button', { name: 'Remove Missing reference' }),
    )
    expect(useAgentComposerStore().workflowReferences).toEqual([])
    expect(useAgentComposerStore().draft).toBe('Keep this prompt')
  })

  it.for(['pointer', 'keyboard'])(
    'removes only the chosen workflow with %s without navigating',
    async (interaction) => {
      useAgentComposerStore().setText('Keep this prompt')
      const { emitted } = mount({
        workflowReferences: [
          { id: 'wf-1', name: 'Water world', textOffset: 0 },
          { id: 'wf-2', name: 'Portrait lighting', textOffset: 0 },
        ],
      })
      const remove = screen.getByRole('button', {
        name: 'Remove Water world reference',
      })
      if (interaction === 'pointer') await userEvent.click(remove)
      else {
        remove.focus()
        await userEvent.keyboard(' ')
      }

      expect(emitted().removeWorkflowReference).toEqual([['wf-1']])
      expect(emitted().openReferenceWorkflow).toBeUndefined()
      expect(emitted().send).toBeUndefined()
      expect(useAgentComposerStore().draft).toBe('Keep this prompt')
    },
  )

  it.for([
    {
      direction: 'ArrowLeft',
      key: '{ArrowLeft}',
      insertedText: 'again ',
      expectedText:
        'again Before Unsaved Workflow between Unsaved Workflow (2) after',
      expectedOffsets: [13, 22] as const,
    },
    {
      direction: 'ArrowRight',
      key: '{ArrowRight}',
      insertedText: ' again',
      expectedText:
        'Before Unsaved Workflow between Unsaved Workflow (2) after again',
      expectedOffsets: [7, 16] as const,
    },
  ])(
    'keeps restored workflow chips when $direction collapses Select All',
    async ({ key, insertedText, expectedText, expectedOffsets }) => {
      useAgentComposerStore().replacePrompt({
        text: 'Before  between  after',
        workflowReferences: [
          { id: 'wf-1', name: 'Unsaved Workflow', textOffset: 7 },
          { id: 'wf-2', name: 'Unsaved Workflow (2)', textOffset: 16 },
        ],
      })
      mount()
      const store = useAgentComposerStore()
      const epoch = store.promptEpoch
      store.setNodeScope('workflows/Unsaved Workflow (3).json')
      expect(store.promptEpoch).toBe(epoch)

      const textbox = screen.getByRole('textbox')
      expect(textbox).toHaveTextContent(
        'Before Unsaved Workflow between Unsaved Workflow (2) after',
      )
      expect(
        within(textbox).getAllByTestId('workflow-reference-chip'),
      ).toHaveLength(2)

      await userEvent.click(textbox)
      await userEvent.keyboard(`{Control>}a{/Control}${key}`)
      await userEvent.keyboard(insertedText)

      expect(textbox).toHaveTextContent(expectedText)
      expect(
        within(textbox).getAllByTestId('workflow-reference-chip'),
      ).toHaveLength(2)
      expect(store.workflowReferences).toEqual([
        {
          id: 'wf-1',
          name: 'Unsaved Workflow',
          textOffset: expectedOffsets[0],
        },
        {
          id: 'wf-2',
          name: 'Unsaved Workflow (2)',
          textOffset: expectedOffsets[1],
        },
      ])
    },
  )

  it('removes the workflow reference before the text caret with Backspace', async () => {
    useAgentComposerStore().setText('keep me')
    const { emitted } = mount({
      workflowReferences: [
        { id: 'wf-1', name: 'Water world', textOffset: 0 },
        { id: 'wf-2', name: 'Portrait lighting', textOffset: 0 },
      ],
    })

    const inlineInput = screen.getByTestId('composer-inline-input')
    const workflowChips = within(inlineInput).getAllByTestId(
      'workflow-reference-chip',
    )
    expect(workflowChips).toHaveLength(2)
    expect(inlineInput).toContainElement(screen.getByRole('textbox'))

    const textbox = screen.getByRole('textbox')
    await userEvent.click(textbox)
    const caret = document.createRange()
    caret.setStartAfter(workflowChips[1])
    caret.collapse(true)
    document.getSelection()?.removeAllRanges()
    document.getSelection()?.addRange(caret)
    await userEvent.keyboard('{Backspace}')

    expect(emitted().removeWorkflowReference).toEqual([['wf-2']])
    expect(useAgentComposerStore().draft).toBe('keep me')
  })

  it('keeps normal text deletion when the caret is not at the start', async () => {
    vi.useFakeTimers()
    const user = userEvent.setup({
      advanceTimers: vi.advanceTimersByTimeAsync,
    })
    useAgentComposerStore().setText('text')
    const { emitted } = mount({
      workflowReferences: [{ id: 'wf-1', name: 'Water world', textOffset: 0 }],
    })

    const textarea = screen.getByRole('textbox')
    textarea.focus()
    await user.click(textarea)
    await vi.advanceTimersByTimeAsync(30)
    await user.keyboard('{ArrowLeft>2/}{Backspace}')

    expect(emitted().removeWorkflowReference).toBeUndefined()
    expect(useAgentComposerStore().draft).toBe('txt')
    expect(
      within(screen.getByTestId('composer-inline-input')).getAllByTestId(
        'workflow-reference-chip',
      ),
    ).toHaveLength(1)
  })

  it('keeps selected nodes inline alongside workflow references', () => {
    const store = useAgentComposerStore()
    store.setNodeScope('workflow-a')
    store.setNodes([{ id: '5', title: 'KSampler' }])
    mount({
      selectionTags: store.nodes,
      workflowReferences: [{ id: 'wf-1', name: 'Water world', textOffset: 0 }],
    })
    expect(
      screen.queryByTestId('composer-node-section'),
    ).not.toBeInTheDocument()
    expect(screen.getByRole('textbox')).toHaveTextContent(
      'Water worldKSampler #5',
    )
  })

  it('keeps added assets in a separate padded section above the prompt', async () => {
    const composer = ref<InstanceType<typeof Composer> | null>(null)
    const Host = defineComponent({
      setup: () => () => h(Composer, { ref: composer }),
    })
    render(Host, { global: { plugins: [i18n] } })
    composer.value?.addAttachment({
      id: 'attachment-1',
      name: 'cat.png',
      ref: 'uploaded_cat.png',
      previewUrl: 'https://example.com/cat.png',
    })
    await nextTick()

    const assetSection = screen.getByTestId('composer-asset-section')
    const inlineInput = screen.getByTestId('composer-inline-input')

    expect(assetSection).toHaveClass('p-3')
    expect(assetSection).toContainElement(
      screen.getByRole('img', { name: 'cat.png' }),
    )
    expect(inlineInput).not.toContainElement(
      screen.getByRole('img', { name: 'cat.png' }),
    )
  })

  it('keeps uploaded attachments when navigating from a staged workflow', async () => {
    useAgentComposerStore().setWorkflowReferences([
      { id: 'wf-1', name: 'Water world', textOffset: 0 },
    ])
    const composer = ref<InstanceType<typeof Composer> | null>(null)
    const onOpenReferenceWorkflow = vi.fn()
    const Host = defineComponent({
      setup: () => () =>
        h(Composer, {
          ref: composer,
          onOpenReferenceWorkflow,
        }),
    })
    render(Host, { global: { plugins: [i18n] } })
    composer.value?.addAttachment({
      id: 'attachment-1',
      name: 'cat.png',
      ref: 'uploaded_cat.png',
    })
    await nextTick()
    await userEvent.click(
      screen.getByRole('button', { name: 'Open Water world' }),
    )
    expect(onOpenReferenceWorkflow).toHaveBeenCalledWith('wf-1', 'Water world')
    expect(
      within(screen.getByTestId('composer-asset-section')).getByRole('group', {
        name: 'cat.png',
      }),
    ).toBeVisible()
  })

  it('keeps the empty prompt hint visible when only nodes are selected', () => {
    mount({ selectionTags: [{ id: '5', title: 'KSampler' }] })

    expect(screen.getByText('Describe what you want to create')).toBeVisible()
  })

  it('hides the conditional entries from the add menu by default', async () => {
    mount()

    await openAddMenu()

    expect(
      screen.queryByRole('menuitem', { name: 'Upload images or files' }),
    ).toBeNull()
    expect(
      screen.queryByRole('menuitem', {
        name: 'Drag in asset from asset panel',
      }),
    ).toBeNull()
  })

  it('emits attach from the add menu when canAttach is set', async () => {
    const { emitted } = mount({ canAttach: true })

    await openAddMenu()
    expect(screen.getByRole('separator')).toBeVisible()
    await userEvent.click(
      await screen.findByRole('menuitem', { name: 'Upload images or files' }),
    )

    expect(emitted().attach).toHaveLength(1)
  })

  it('emits openAssets from the add menu when canOpenAssets is set', async () => {
    const { emitted } = mount({ canOpenAssets: true })

    await openAddMenu()
    expect(
      screen.getAllByRole('menuitem').map((item) => item.textContent.trim()),
    ).toEqual(['Drag in asset from asset panel', 'Nodes', 'Workflows'])
    await userEvent.click(
      await screen.findByRole('menuitem', {
        name: 'Drag in asset from asset panel',
      }),
    )

    expect(emitted().openAssets).toHaveLength(1)
  })

  it('enters graph selection mode without querying the mention picker', async () => {
    const getMentionNodes = vi.fn(() => [])
    const { emitted } = mount({ getMentionNodes })

    await userEvent.click(await openAddMenu())

    expect(emitted().selectNodes).toHaveLength(1)
    expect(getMentionNodes).not.toHaveBeenCalled()
  })

  it.for([
    {
      label: 'unique title',
      nodes: [{ id: '5', title: 'KSampler' }],
      labels: ['KSampler #5'],
    },
    {
      label: 'duplicate titles',
      nodes: [
        { id: '5', title: 'KSampler' },
        { id: '7', title: 'KSampler' },
      ],
      labels: ['KSampler #5', 'KSampler #7'],
    },
  ])(
    'identifies inline nodes with $label by their IDs',
    ({ nodes, labels }) => {
      const store = useAgentComposerStore()
      store.setNodeScope('workflow-a')
      store.setNodes(nodes)
      mount({ selectionTags: store.nodes })
      expect(
        screen
          .getAllByTestId('node-reference-chip')
          .map((chip) => chip.textContent),
      ).toEqual(labels)
      expect(
        screen.queryByTestId('composer-node-section'),
      ).not.toBeInTheDocument()
      expect(
        screen.queryByRole('button', { name: 'Show KSampler #5 on canvas' }),
      ).toBeNull()
    },
  )

  it('removes an inline node without focusing its canvas node', async () => {
    const store = useAgentComposerStore()
    store.setNodeScope('workflow-a')
    const node = { id: '5', title: 'KSampler' }
    store.setNodes([node])
    const { emitted } = mount({ selectionTags: store.nodes })
    await userEvent.click(screen.getByRole('textbox'))
    await userEvent.keyboard('{Control>}a{/Control}{Backspace}')
    expect(emitted().removeTag).toEqual([[selectedNodeKey(node)]])
    expect(emitted().focusTag).toBeUndefined()
    expect(store.nodes).toEqual([])
  })

  it('renders an attachment preview and removes it from the composer', async () => {
    const composer = ref<InstanceType<typeof Composer> | null>(null)
    const Host = defineComponent({
      setup: () => () => h(Composer, { ref: composer }),
    })
    render(Host, { global: { plugins: [i18n] } })
    composer.value?.addAttachment({
      id: 'attachment-1',
      name: 'cat.png',
      ref: 'uploaded_cat.png',
      previewUrl: 'https://example.com/cat.png',
    })
    await nextTick()

    expect(screen.getByRole('img', { name: 'cat.png' })).toHaveAttribute(
      'src',
      'https://example.com/cat.png',
    )

    await userEvent.click(
      screen.getByRole('button', { name: 'Remove cat.png' }),
    )
    expect(screen.queryByRole('img', { name: 'cat.png' })).toBeNull()
  })

  describe('insert', () => {
    beforeEach(() => {
      vi.useFakeTimers()
    })

    function mountWithInsert() {
      const composer = ref<InstanceType<typeof Composer> | null>(null)
      const Host = defineComponent({
        setup: () => () => h(Composer, { ref: composer }),
      })
      render(Host, { global: { plugins: [i18n] } })
      return {
        composer,
        insert: (text: string, attribution?: AgentStarterPromptAttribution) =>
          composer.value?.insert(
            text,
            attribution ?? {
              promptId: 'slot_1',
              promptIndex: 0,
              promptCount: 5,
              visiblePromptCount: 5,
              promptTextHash: 'deadbeef',
              locale: 'en',
            },
          ),
      }
    }

    it('inserts text and focuses immediately', async () => {
      const { insert } = mountWithInsert()
      const textarea = screen.getByRole('textbox')
      const focusSpy = vi.spyOn(textarea, 'focus')

      insert('foo')
      await nextTick()

      expect(useAgentComposerStore().draft).toBe('foo')
      expect(textarea).toHaveFocus()
      expect(focusSpy).toHaveBeenCalledOnce()
    })

    it('accepts unidentified suggestion inserts at the exposed boundary', async () => {
      const { composer } = mountWithInsert()

      composer.value?.insert('foo', undefined)
      await nextTick()

      const store = useAgentComposerStore()
      expect(store.draft).toBe('foo')
      expect(store.promptOrigin).toBe('suggestion')
      expect(store.starterPrompt).toBeNull()
    })
  })
})
