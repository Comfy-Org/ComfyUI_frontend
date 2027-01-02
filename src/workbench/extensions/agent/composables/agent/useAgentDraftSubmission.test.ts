import type { AgentComposerDropReason } from '@comfyorg/telemetry/types'
import { afterEach, assert, describe, expect, it, vi } from 'vitest'
import { computed, effectScope, nextTick, ref, shallowRef, watch } from 'vue'
import type { EffectScope } from 'vue'

import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { createMockLoadedWorkflow } from '@/utils/__tests__/litegraphTestUtils'
import type { GateHoldSnapshot } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import { useAgentConversationStore } from '@/workbench/extensions/agent/stores/agent/agentConversationStore'
import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'
import type { WorkflowReference } from '@/workbench/extensions/agent/types/workflowReference'

import type {
  DraftSendOutcome,
  SubmissionMeta,
} from './useAgentDraftSubmission'
import {
  pendingAssetOwnerKey,
  useAgentDraftSubmission,
} from './useAgentDraftSubmission'
import type { SelectedNode } from './useCanvasSelection'
import { useCanvasSelection } from './useCanvasSelection'

type ComposerStore = ReturnType<typeof useAgentComposerStore>
type Send = (
  text: string,
  attachments: ComposerAttachment[],
  nodes: SelectedNode[],
  references: WorkflowReference[],
  meta: SubmissionMeta,
  releaseGate: () => void,
  target: ComfyWorkflow,
) => Promise<DraftSendOutcome>

const scopes: EffectScope[] = []
afterEach(() => {
  for (const scope of scopes.splice(0)) scope.stop()
})

function setup() {
  const scope = effectScope()
  scopes.push(scope)
  const fixture = scope.run(() => {
    const composer = useAgentComposerStore()
    composer.replaceDraft({
      text: '  Compare these  ',
      attachments: [
        {
          id: 'upload-1',
          name: 'cat.png',
          ref: 'uploaded-cat',
          previewUrl: 'blob:cat',
        },
      ],
      workflowReferences: [
        { id: 'wf-reference', name: 'Lighting', textOffset: 0 },
      ],
    })
    const target = shallowRef<ComfyWorkflow | null>(
      createMockLoadedWorkflow({
        path: 'workflows/target.json',
        instanceId: 'inst-target',
      }),
    )
    const nodeWorkflow = shallowRef(target.value)
    const editableWorkflowId = ref<string | undefined>('wf-target')
    const canSubmit = ref(true)
    watch(
      target,
      (workflow) =>
        composer.setNodeScope(workflow?.instanceId ?? workflow?.path ?? null),
      {
        immediate: true,
        flush: 'sync',
      },
    )
    const selection = useCanvasSelection({
      staged: computed({ get: () => composer.nodes, set: composer.setNodes }),
      selection: [],
      isLive: true,
      isTracking: false,
    })
    selection.replace([{ id: '12', title: 'KSampler' }])
    const original = {
      draft: composer.draft,
      attachments: [...composer.attachments],
      references: [...composer.workflowReferences],
      nodes: [...selection.staged.value],
    }
    let resolveSend: (outcome: DraftSendOutcome) => void = () => {}
    const promise = new Promise<DraftSendOutcome>((resolve) => {
      resolveSend = resolve
    })
    const pending = { promise, resolve: resolveSend }
    const send = vi.fn<Send>(() => pending.promise)
    const onRejected = vi.fn<(reason: AgentComposerDropReason) => void>()
    const options = {
      canSubmit: () => canSubmit.value,
      onSubmit: vi.fn(),
      onRejected,
      target: () => target.value,
      editableWorkflowId: () => editableWorkflowId.value,
      selection: {
        ...selection,
        workflow: () => nodeWorkflow.value,
        exit: () => {},
      },
      send,
    }
    let submission = useAgentDraftSubmission(options)
    let mountedScope = scope
    return {
      composer,
      conversation: useAgentConversationStore(),
      selection,
      original,
      target,
      nodeWorkflow,
      editableWorkflowId,
      canSubmit,
      pending,
      send,
      onRejected,
      unmount() {
        mountedScope.stop()
      },
      remount() {
        mountedScope.stop()
        mountedScope = effectScope()
        scopes.push(mountedScope)
        mountedScope.run(() => {
          submission = useAgentDraftSubmission(options)
        })
      },
      submit() {
        return submission.submit(
          composer.draft.trim(),
          composer.attachments,
          composer.workflowReferences,
        )
      },
      withdrawSubmission(
        clientMessageId: string,
        snapshot?: GateHoldSnapshot,
        expectedRevision?: number,
      ) {
        submission.withdrawSubmission(
          clientMessageId,
          snapshot,
          expectedRevision,
        )
      },
      submitDirect: (
        text: string,
        nodes: SelectedNode[],
        inputMethod:
          | 'selection_toolbox'
          | 'selection_toolbox_suggestion' = 'selection_toolbox',
      ) => submission.submitDirect({ text, nodes, inputMethod }),
    }
  })
  if (!fixture) throw new Error('Draft submission scope did not run')
  return fixture
}

describe('Agent draft submission', () => {
  it.for(['composer', 'toolbox'] as const)(
    'keeps the instance address on pending and failed %s messages',
    async (source) => {
      const { selection, conversation, submit, submitDirect, send } = setup()
      const nodes = [
        { id: '12', title: 'KSampler', address: '71/12', hostPath: ['71'] },
      ]
      selection.replace(nodes)
      send.mockImplementation(
        async (_text, _attachments, _nodes, _refs, meta) => {
          expect(conversation.entries).toMatchObject([
            { tags: ['KSampler #71/12'], pending: { status: 'sending' } },
          ])
          conversation.failPendingSend(meta.clientMessageId, {
            kind: 'network',
            message: 'offline',
          })
          return 'failed'
        },
      )

      await (source === 'composer' ? submit() : submitDirect('Explain', nodes))

      expect(conversation.entries).toMatchObject([
        { tags: ['KSampler #71/12'], pending: { status: 'failed' } },
      ])
    },
  )

  it('restores an untouched skill draft with its references when a gate withdraws it', async () => {
    const { composer, conversation, submit, pending } = setup()
    composer.setSkillScope('workspace-a')
    composer.applyEditorPrompt({
      ...composer.prompt,
      references: [
        ...composer.prompt.references,
        {
          kind: 'skill',
          name: 'portrait',
          description: 'Use defaults',
          scope: 'workspace-a',
          textOffset: composer.draft.length,
        },
      ],
    })
    const prompt = composer.prompt
    const sending = submit()
    pending.resolve('withdrawn')
    await sending
    expect(composer.prompt).toEqual(prompt)
    expect(conversation.entries).toEqual([])
  })

  it('restores an attached error reference and its origin when a gate withdraws it', async () => {
    const { composer, submit, pending } = setup()
    composer.setErrorContext({
      scope: 'card',
      count: 1,
      label: 'Execution failed',
      severity: 'error',
      problems: [{ category: 'execution_failure', message: 'boom' }],
    })
    const prompt = composer.prompt
    const sending = submit()
    pending.resolve('withdrawn')
    await sending
    expect(composer.prompt).toEqual(prompt)
    expect(composer.promptOrigin).toBe('error_context')
  })

  it('clears the complete draft before sending its snapshot and preserves subsequent typing on success', async () => {
    const {
      composer,
      conversation,
      selection,
      original,
      target,
      submit,
      send,
      pending,
    } = setup()
    send.mockImplementation(() => {
      expect(composer.draft).toBe('')
      expect(composer.attachments).toEqual([])
      expect(composer.workflowReferences).toEqual([])
      expect(selection.staged.value).toEqual([])
      expect(conversation.entries).toMatchObject([
        { role: 'user', text: 'Compare these', pending: { status: 'sending' } },
      ])
      return pending.promise
    })
    const sending = submit()
    expect(send).toHaveBeenCalledWith(
      'Compare these',
      original.attachments,
      original.nodes,
      original.references,
      {
        clientMessageId: expect.any(String),
        inputMethod: 'typed',
        starterPrompt: null,
        skillCount: 0,
      },
      expect.any(Function),
      target.value,
    )
    composer.setText('Next prompt')
    conversation.takePendingSend(send.mock.calls[0][4].clientMessageId)
    pending.resolve('sent')
    await sending
    expect(composer.draft).toBe('Next prompt')
  })

  it('does not refill the composer when the send fails after gates (O0-04)', async () => {
    const { composer, conversation, selection, submit, send } = setup()
    send.mockImplementation(
      async (_text, _attachments, _nodes, _refs, meta, releaseGate) => {
        releaseGate()
        conversation.failPendingSend(meta.clientMessageId, {
          kind: 'network',
          message: 'offline',
        })
        return 'failed'
      },
    )

    await submit()

    expect(composer.draft).toBe('')
    expect(composer.attachments).toEqual([])
    expect(composer.workflowReferences).toEqual([])
    expect(selection.staged.value).toEqual([])
    expect(conversation.entries).toMatchObject([
      {
        role: 'user',
        text: 'Compare these',
        pending: {
          status: 'failed',
          failure: { kind: 'network', message: 'offline' },
        },
      },
    ])
  })

  it.for([
    'cannot_submit',
    'no_target',
    'empty',
    'attachment_uploading',
  ] as const)(
    'preserves the draft and reports why when final admission rejects it: %s',
    async (reason) => {
      const {
        composer,
        selection,
        target,
        canSubmit,
        submit,
        send,
        onRejected,
      } = setup()
      if (reason === 'cannot_submit') canSubmit.value = false
      if (reason === 'no_target') target.value = null
      if (reason === 'empty') {
        composer.replaceDraft({
          text: ' ',
          attachments: [],
          workflowReferences: composer.workflowReferences,
        })
      }
      if (reason === 'attachment_uploading')
        composer.updateAttachment('upload-1', { uploading: true })
      const draft = composer.draft
      const attachments = [...composer.attachments]
      const references = [...composer.workflowReferences]
      const nodes = [...selection.staged.value]

      await submit()

      expect(send).not.toHaveBeenCalled()
      expect(onRejected).toHaveBeenCalledExactlyOnceWith(reason)
      expect(composer.draft).toBe(draft)
      expect(composer.attachments).toEqual(attachments)
      expect(composer.workflowReferences).toEqual(references)
      expect(selection.staged.value).toEqual(nodes)
    },
  )

  it('restores an untouched draft with its original whitespace and previews after immediate gate withdrawal', async () => {
    const { composer, selection, original, submit, send } = setup()
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    send.mockResolvedValue('withdrawn')

    await submit()

    expect(composer.draft).toBe(original.draft)
    expect(composer.attachments).toEqual(original.attachments)
    expect(composer.workflowReferences).toEqual(original.references)
    expect(selection.staged.value).toEqual(original.nodes)
    expect(revoke).not.toHaveBeenCalled()
  })

  it('retains media through a pending or failed send and releases it once accepted', async () => {
    const { composer, conversation, submit, send, pending } = setup()
    const revoke = vi.spyOn(URL, 'revokeObjectURL')
    composer.addAttachment({
      id: 'video',
      name: 'clip.mp4',
      ref: 'clip.mp4',
      mediaKind: 'video',
      mediaUrl: 'blob:video',
    })
    composer.referenceAttachment('video')
    const sending = submit()
    composer.releaseUnusedAssets()
    expect(revoke).not.toHaveBeenCalled()
    conversation.failPendingSend(send.mock.calls[0][4].clientMessageId, {
      kind: 'network',
      message: 'offline',
    })
    pending.resolve('failed')
    await sending
    await nextTick()
    expect(revoke).not.toHaveBeenCalled()
    conversation.takePendingSend(send.mock.calls[0][4].clientMessageId)
    composer.releaseRetainedAssets(
      pendingAssetOwnerKey(send.mock.calls[0][4].clientMessageId),
    )
    expect(revoke.mock.calls).toEqual([['blob:cat'], ['blob:video']])
  })

  it('does not recover over an edit that was subsequently cleared', async () => {
    const { composer, selection, submit, pending } = setup()
    const sending = submit()
    composer.setText('Changed my mind')
    composer.setText('')
    pending.resolve('withdrawn')
    await sending

    expect(composer.draft).toBe('')
    expect(composer.attachments).toEqual([])
    expect(composer.workflowReferences).toEqual([])
    expect(selection.staged.value).toEqual([])
  })

  it('restores repeated mentions and unmentioned assets with their original inline positions after withdrawal', async () => {
    const { composer, submit, send } = setup()
    composer.referenceAttachment('upload-1')
    composer.referenceAttachment('upload-1')
    composer.addAttachment({
      id: 'upload-2',
      name: 'background.png',
      ref: 'background.png',
    })
    const prompt = composer.prompt
    const attachments = [...composer.attachments]
    send.mockResolvedValue('withdrawn')

    await submit()

    expect(composer.prompt).toEqual(prompt)
    expect(composer.attachments).toEqual(attachments)
    expect(
      composer.prompt.references.filter((item) => item.kind === 'asset'),
    ).toHaveLength(2)
  })

  it('keeps a newer tray attachment instead of restoring a withdrawn gate hold', async () => {
    const { composer, submit, pending } = setup()
    const sending = submit()
    composer.addAttachment({ id: 'new', name: 'new.png', ref: 'new.png' })
    pending.resolve('withdrawn')

    await sending

    expect(composer.prompt).toEqual({ text: '', references: [] })
    expect(composer.attachments).toEqual([
      { id: 'new', name: 'new.png', ref: 'new.png' },
    ])
  })

  it.for(['pending', 'failed'])(
    'keeps edits made while the panel is closed when the submission is %s',
    async (phase) => {
      const { composer, submit, pending, unmount, remount } = setup()
      const sending = submit()
      unmount()
      if (phase === 'failed') {
        pending.resolve('failed')
        await sending
      }
      composer.setText('New input')
      composer.setText('')
      pending.resolve('withdrawn')
      await sending
      remount()

      expect(composer.draft).toBe('')
      expect(composer.workflowReferences).toEqual([])
      expect(composer.attachments).toEqual([])
    },
  )

  it('preserves a reference-only edit after reopening even when it is undone', async () => {
    const { composer, submit, pending, remount } = setup()
    const sending = submit()
    remount()
    composer.setWorkflowReferences([
      { id: 'wf-new', name: 'New reference', textOffset: 0 },
    ])
    composer.setWorkflowReferences([])
    pending.resolve('withdrawn')
    await sending

    expect(composer.draft).toBe('')
    expect(composer.workflowReferences).toEqual([])
  })

  it('does not submit twice while the original request is gate-held after reopening', async () => {
    const {
      composer,
      conversation,
      submit,
      send,
      onRejected,
      pending,
      remount,
    } = setup()
    const sending = submit()
    remount()
    composer.setText('Next prompt')
    await submit()
    expect(send).toHaveBeenCalledOnce()
    expect(onRejected).toHaveBeenCalledExactlyOnceWith('submission_pending')
    conversation.takePendingSend(send.mock.calls[0][4].clientMessageId)
    pending.resolve('sent')
    await sending

    expect(composer.draft).toBe('Next prompt')
    expect(composer.workflowReferences).toEqual([])
    expect(composer.attachments).toEqual([])
  })

  it('ignores the older attempt when a new context has already submitted', async () => {
    const { composer, submit, send, pending, remount, withdrawSubmission } =
      setup()
    const first = submit()
    remount()
    const firstCanceled = composer.cancelGateHold()
    assert.exists(firstCanceled)
    withdrawSubmission(firstCanceled.clientMessageId, firstCanceled.snapshot)
    composer.setText('New chat draft')
    let resolveNext: (sent: DraftSendOutcome) => void = () => {}
    const next = new Promise<DraftSendOutcome>((resolve) => {
      resolveNext = resolve
    })
    send.mockImplementationOnce(() => next)
    const second = submit()
    pending.resolve('withdrawn')
    await first
    expect(composer.draft).toBe('')
    resolveNext('withdrawn')
    await second

    expect(composer.draft).toBe('New chat draft')
    composer.setText('')
    await nextTick()
    remount()
    expect(composer.draft).toBe('')
  })

  it('does not recover into a changed composer context', async () => {
    const { composer, selection, submit, pending } = setup()
    const sending = submit()
    composer.cancelGateHold()
    composer.setText('Changed')
    composer.setText('')
    pending.resolve('withdrawn')
    await sending

    expect(composer.draft).toBe('')
    expect(composer.attachments).toEqual([])
    expect(composer.workflowReferences).toEqual([])
    expect(selection.staged.value).toEqual([])
  })

  it('excludes the current target from recovered references and keeps old nodes out of the new target', async () => {
    const {
      composer,
      selection,
      original,
      target,
      editableWorkflowId,
      submit,
      pending,
    } = setup()
    const sending = submit()
    target.value = createMockLoadedWorkflow({ path: 'workflows/lighting.json' })
    editableWorkflowId.value = 'wf-reference'
    pending.resolve('withdrawn')
    await sending

    expect(composer.draft).toBe(original.draft)
    expect(composer.attachments).toEqual(original.attachments)
    expect(composer.workflowReferences).toEqual([])
    expect(selection.staged.value).toEqual([])
  })

  it('does not submit or recover nodes associated with a different workflow', async () => {
    const {
      composer,
      selection,
      original,
      target,
      nodeWorkflow,
      submit,
      send,
    } = setup()
    nodeWorkflow.value = createMockLoadedWorkflow({
      path: 'workflows/other.json',
      instanceId: 'inst-other',
    })
    send.mockResolvedValue('withdrawn')
    await submit()

    expect(send).toHaveBeenCalledWith(
      'Compare these',
      original.attachments,
      [],
      original.references,
      {
        clientMessageId: expect.any(String),
        inputMethod: 'typed',
        starterPrompt: null,
        skillCount: 0,
      },
      expect.any(Function),
      target.value,
    )
    expect(composer.draft).toBe(original.draft)
    expect(selection.staged.value).toEqual([])
  })

  it('gives each send attempt its own client message id', async () => {
    const { composer, submit, send } = setup()
    send.mockResolvedValue('sent')

    await submit()
    composer.setText('and again')
    await submit()

    const [first, second] = send.mock.calls.map((call) => call[4])
    expect(first.clientMessageId).toEqual(expect.any(String))
    expect(second.clientMessageId).not.toBe(first.clientMessageId)
  })

  it.for([
    {
      origin: 'suggestion',
      mark: (store: ComposerStore) => store.markSuggestedPrompt(),
    },
    {
      origin: 'edited',
      mark: (store: ComposerStore) =>
        store.replacePrompt({ text: 'Compare these', workflowReferences: [] }),
    },
  ])('reports the $origin the draft came from', async ({ origin, mark }) => {
    const { composer, submit, send } = setup()
    send.mockResolvedValue('sent')
    mark(composer)

    await submit()

    expect(send.mock.calls[0][4]).toEqual({
      clientMessageId: expect.any(String),
      inputMethod: origin,
      starterPrompt: null,
      skillCount: 0,
    })
  })

  it('carries the starter prompt a suggestion came from into the send', async () => {
    const { composer, submit, send } = setup()
    send.mockResolvedValue('sent')
    composer.markSuggestedPrompt({ id: 'slot_2', clickId: 'click-1' })

    await submit()

    expect(send.mock.calls[0][4]).toEqual({
      clientMessageId: expect.any(String),
      inputMethod: 'suggestion',
      starterPrompt: { id: 'slot_2', clickId: 'click-1' },
      skillCount: 0,
    })
  })

  it('does not carry it into the next send', async () => {
    const { composer, submit, send } = setup()
    send.mockResolvedValue('sent')
    composer.markSuggestedPrompt({ id: 'slot_2', clickId: 'click-1' })

    await submit()
    composer.setText('and again')
    await submit()

    expect(send.mock.calls[1][4]).toEqual({
      clientMessageId: expect.any(String),
      inputMethod: 'typed',
      starterPrompt: null,
      skillCount: 0,
    })
  })

  it('reports withdrawn gate retries as separate attempts joined to the same starter click', async () => {
    const { composer, submit, send } = setup()
    send.mockResolvedValue('withdrawn')
    composer.markSuggestedPrompt({ id: 'slot_3', clickId: 'click-2' })

    await submit()
    await submit()

    expect(send.mock.calls.map((call) => call[4])).toEqual([
      {
        clientMessageId: expect.any(String),
        inputMethod: 'suggestion',
        starterPrompt: { id: 'slot_3', clickId: 'click-2' },
        skillCount: 0,
      },
      {
        clientMessageId: expect.any(String),
        inputMethod: 'suggestion',
        starterPrompt: { id: 'slot_3', clickId: 'click-2' },
        skillCount: 0,
      },
    ])
    expect(send.mock.calls[1][4].clientMessageId).not.toBe(
      send.mock.calls[0][4].clientMessageId,
    )
  })

  it('reports skillCount 1 on send', async () => {
    const { composer, submit, send } = setup()
    composer.setSkillScope('workspace-a')
    composer.applyEditorPrompt({
      ...composer.prompt,
      references: [
        ...composer.prompt.references,
        {
          kind: 'skill',
          name: 'portrait',
          description: 'Use defaults',
          scope: 'workspace-a',
          textOffset: composer.draft.length,
        },
      ],
    })
    send.mockResolvedValueOnce('sent')

    await submit()

    expect(send.mock.calls.map((call) => call[4])).toEqual([
      {
        clientMessageId: expect.any(String),
        inputMethod: 'typed',
        starterPrompt: null,
        skillCount: 1,
      },
    ])
  })

  it('restores node references only to the workflow instance that supplied them', async () => {
    const { composer, selection, target, nodeWorkflow, submit, pending } =
      setup()
    const firstInstance = createMockLoadedWorkflow({
      path: 'workflows/target.json',
      instanceId: 'inst-1',
    })
    target.value = firstInstance
    nodeWorkflow.value = firstInstance
    composer.replaceDraft({
      text: '  ',
      attachments: [],
      workflowReferences: [],
    })
    composer.applyEditorPrompt({
      text: '@KSampler ',
      references: [
        {
          kind: 'node',
          node: { id: '12', title: 'KSampler' },
          scope: 'inst-1',
          textOffset: 0,
        },
      ],
    })
    selection.replace([{ id: '12', title: 'KSampler' }])

    const sending = submit()
    target.value = createMockLoadedWorkflow({
      path: 'workflows/target.json',
      instanceId: 'inst-2',
    })
    pending.resolve('withdrawn')
    await sending

    expect(composer.nodes).toEqual([])
    expect(selection.staged.value).toEqual([])
  })

  it('retains node references on withdrawal when the same workflow instance is renamed', async () => {
    const { composer, selection, target, nodeWorkflow, submit, pending } =
      setup()
    const instance = createMockLoadedWorkflow({
      path: 'workflows/target.json',
      instanceId: 'inst-1',
    })
    target.value = instance
    nodeWorkflow.value = instance
    composer.replaceDraft({
      text: '  ',
      attachments: [],
      workflowReferences: [],
    })
    selection.replace([{ id: '12', title: 'KSampler' }])

    const sending = submit()
    target.value = createMockLoadedWorkflow({
      path: 'workflows/renamed.json',
      instanceId: 'inst-1',
    })
    pending.resolve('withdrawn')
    await sending

    expect(selection.staged.value).toEqual([{ id: '12', title: 'KSampler' }])
  })

  it('restores promptOrigin and starterPrompt chip on gate withdrawal', async () => {
    const { composer, submit, send } = setup()
    send.mockResolvedValue('withdrawn')
    composer.markSuggestedPrompt({ id: 'slot_3', clickId: 'click-2' })

    await submit()

    expect(composer.promptOrigin).toBe('suggestion')
    expect(composer.starterPrompt).toEqual({
      id: 'slot_3',
      clickId: 'click-2',
    })
  })

  it('preserves newer text entered before switching away when a send withdraws off screen', async () => {
    const { composer, conversation, submit, pending } = setup()
    conversation.setThreadId('th-a')
    composer.activateDraft('thread:th-a')
    composer.setText('submitted message')

    const sending = submit()
    composer.setText('newer draft in a')
    conversation.setThreadId('th-b')
    composer.activateDraft('thread:th-b')

    pending.resolve('withdrawn')
    await sending

    conversation.setThreadId('th-a')
    composer.activateDraft('thread:th-a')
    expect(composer.draft).toBe('newer draft in a')
  })

  it('restores a withdrawn send off screen when the origin chat has no newer kept draft', async () => {
    const { composer, conversation, submit, pending } = setup()
    conversation.setThreadId('th-a')
    composer.activateDraft('thread:th-a')
    composer.setText('submitted message')

    const sending = submit()
    conversation.setThreadId('th-b')
    composer.activateDraft('thread:th-b')

    pending.resolve('withdrawn')
    await sending

    conversation.setThreadId('th-a')
    composer.activateDraft('thread:th-a')
    expect(composer.draft).toBe('submitted message')
  })

  it('settles a staged pending send into a non-sending state when pre-admission send throws', async () => {
    const { composer, conversation, send, submit } = setup()
    conversation.setThreadId('th-a')
    composer.activateDraft('thread:th-a')
    composer.setText('pre-admission throw')
    send.mockRejectedValueOnce(new Error('consent helper crashed'))

    await expect(submit()).rejects.toThrow('consent helper crashed')

    expect(conversation.hasSendingPendingSend).toBe(false)
    expect(composer.draft).toBe('pre-admission throw')
  })

  it('sends a direct submission without clobbering an existing panel draft or its origin', async () => {
    const {
      composer,
      selection,
      original,
      target,
      submitDirect,
      send,
      pending,
    } = setup()
    composer.markSuggestedPrompt({ id: 'slot_1', clickId: 'click-9' })
    const sending = submitDirect(
      'What does this node do?',
      [{ id: '99', title: 'SaveImage' }],
      'selection_toolbox_suggestion',
    )

    expect(send).toHaveBeenCalledWith(
      'What does this node do?',
      [],
      [{ id: '99', title: 'SaveImage' }],
      [],
      {
        clientMessageId: expect.any(String),
        inputMethod: 'selection_toolbox_suggestion',
        starterPrompt: null,
        skillCount: 0,
      },
      expect.any(Function),
      target.value,
    )
    expect(composer.draft).toBe(original.draft)
    expect(composer.attachments).toEqual(original.attachments)
    expect(selection.staged.value).toEqual(original.nodes)
    expect(composer.promptOrigin).toBe('suggestion')
    expect(composer.starterPrompt).toEqual({ id: 'slot_1', clickId: 'click-9' })

    pending.resolve('sent')
    expect(await sending).toBe('sent')
    expect(composer.draft).toBe(original.draft)
    expect(composer.promptOrigin).toBe('suggestion')
  })

  it('recovers a withdrawn direct submission into an empty panel composer with its nodes and origin', async () => {
    const { composer, selection, submitDirect, send } = setup()
    composer.clearDraft()
    selection.replace([])
    send.mockResolvedValue('withdrawn')

    const outcome = await submitDirect(
      'Why is this failing?',
      [{ id: '99', title: 'KSampler' }],
      'selection_toolbox',
    )

    expect(outcome).toBe('withdrawn')
    expect(composer.draft.trim()).toBe('Why is this failing?')
    expect(selection.staged.value).toEqual([{ id: '99', title: 'KSampler' }])
    expect(composer.promptOrigin).toBe('selection_toolbox')
  })

  it('keeps an existing panel draft intact when a direct submission withdraws', async () => {
    const { composer, original, submitDirect, send } = setup()
    composer.markSuggestedPrompt({ id: 'slot_2', clickId: 'click-4' })
    send.mockResolvedValue('withdrawn')

    const outcome = await submitDirect(
      'Why is this failing?',
      [{ id: '99', title: 'KSampler' }],
      'selection_toolbox',
    )

    expect(outcome).toBe('withdrawn_unrestored')
    expect(composer.draft).toBe(original.draft)
    expect(composer.promptOrigin).toBe('suggestion')
    expect(composer.starterPrompt).toEqual({ id: 'slot_2', clickId: 'click-4' })
  })
})
