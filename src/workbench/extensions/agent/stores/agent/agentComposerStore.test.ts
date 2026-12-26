import { getActivePinia } from 'pinia'
import { describe, expect, it, onTestFinished, vi } from 'vitest'
import { nextTick } from 'vue'

import {
  getWorkspaceId,
  setStorageAccountSubject,
  StorageKeys,
} from '@/platform/workflow/persistence/base/storageKeys'

vi.mock(import('@/platform/distribution/types'), () => ({ isCloud: true }))

import { buildEntryPointContext } from '@/platform/workflowErrors/agentEntryPoint'

import { useAgentComposerStore } from './agentComposerStore'

describe('composer reference ownership', () => {
  it('does not let late pasted-name metadata overwrite a withdrawn gate-held draft', () => {
    const store = useAgentComposerStore()
    store.setSkillScope('scope')
    const reference = {
      kind: 'skill' as const,
      name: 'portrait',
      description: '',
      scope: 'scope',
      textOffset: 0,
      resolvePastedName: true as const,
    }
    store.restorePrompt({ text: ' colors', references: [reference] })
    const snapshot = {
      prompt: store.prompt,
      attachments: [],
    }
    const resolved = {
      text: ' colors',
      references: [
        { ...reference, description: 'Resolved', resolvePastedName: undefined },
      ],
    }
    const id = store.startGateHold('cm-1')
    store.resolveSkillMetadata(resolved)
    expect(store.prompt).toEqual({ text: '', references: [] })
    expect(store.cancelGateHold()?.clientMessageId).toBe('cm-1')
    store.releaseGateHold(id)
    store.restorePrompt(snapshot.prompt, snapshot.attachments)
    store.resolveSkillMetadata(resolved)
    expect(store.prompt.references[0]).toMatchObject({
      description: 'Resolved',
    })
  })

  it('invalidates the old-scope skill and undo history on scope change while preserving other references', () => {
    const store = useAgentComposerStore()
    store.setSkillScope('workspace-a')
    const skill = {
      kind: 'skill' as const,
      name: 'portrait',
      description: 'Use defaults',
      scope: 'workspace-a',
      textOffset: 0,
    }
    const workflow = {
      kind: 'workflow' as const,
      id: 'workflow',
      name: 'Reference',
      textOffset: 0,
    }
    store.restorePrompt({ text: 'Keep this', references: [skill, workflow] })
    const previous = store.prompt
    const epoch = store.promptEpoch
    store.setSkillScope('workspace-b')
    expect(store.prompt).toEqual({ text: 'Keep this', references: [workflow] })
    expect(store.promptEpoch).toBeGreaterThan(epoch)
    store.applyEditorPrompt(previous)
    expect(store.prompt).toEqual({ text: 'Keep this', references: [workflow] })
  })

  it('keeps held attachment previews when the draft is cleared', () => {
    const store = useAgentComposerStore()
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const held = {
      id: 'held',
      name: 'held.png',
      ref: 'held.png',
      previewUrl: 'blob:held',
    }
    store.addAttachment(held)
    store.holdAssets(['held'])
    store.clearDraft()
    expect(revoke).not.toHaveBeenCalled()
    store.restorePrompt({ text: 'back', references: [] }, [held])
    expect(store.attachments).toEqual([held])
    revoke.mockRestore()
  })

  it('releases obsolete previews while retaining assets explicitly retained by an owner key', () => {
    const store = useAgentComposerStore()
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const retained = {
      id: 'retained',
      name: 'retained.png',
      ref: 'retained.png',
      previewUrl: 'blob:retained',
    }
    store.addAttachment({
      id: 'old',
      name: 'old.png',
      ref: 'old.png',
      previewUrl: 'blob:old',
    })
    store.addAttachment(retained)
    store.retainAssets('pending:cm-1', ['old', 'retained'])
    const gateId = store.startGateHold('cm-1')
    store.restorePrompt({ text: 'New draft', references: [] }, [retained])
    store.releaseRetainedAssets('pending:cm-1')
    expect(store.cancelGateHold()?.clientMessageId).toBe('cm-1')
    expect(store.cancelGateHold()).toBeNull()
    store.releaseGateHold(gateId)
    store.releaseUnusedAssets()
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:old')
    expect(store.attachments).toEqual([retained])
    expect(store.draft).toBe('New draft')
    expect(store.referenceAttachment('old')).toBe(false)
    expect(store.referenceAttachment('retained')).toBe(true)
  })

  it('keeps every asset occurrence and updates all of them after upload', () => {
    const store = useAgentComposerStore()
    store.addAttachment({
      id: 'image',
      name: 'source.png',
      ref: '',
      uploading: true,
    })
    store.referenceAttachment('image')
    store.referenceAttachment('image')
    const snapshot = store.prompt
    expect(snapshot.references).toHaveLength(2)

    store.updateAttachment('image', { ref: 'uploaded.png', uploading: false })
    store.applyEditorPrompt(snapshot)
    expect(store.prompt.references).toEqual(
      snapshot.references.map((reference) => ({
        ...reference,
        attachment: {
          id: 'image',
          name: 'source.png',
          ref: 'uploaded.png',
          uploading: false,
        },
      })),
    )
    expect(store.attachments).toHaveLength(1)
  })

  it('updates a tray upload without reinserting its deleted inline mention', () => {
    const store = useAgentComposerStore()
    store.addAttachment({
      id: 'image',
      name: 'source.png',
      ref: '',
      uploading: true,
    })
    store.referenceAttachment('image')
    const snapshot = store.prompt
    store.removeReference('asset:image')
    store.updateAttachment('image', { ref: 'uploaded.png', uploading: false })
    expect(store.prompt.references).toEqual([])
    expect(store.attachments).toEqual([
      {
        id: 'image',
        name: 'source.png',
        ref: 'uploaded.png',
        uploading: false,
      },
    ])
    store.applyEditorPrompt(snapshot)
    expect(store.attachments).toEqual([
      {
        id: 'image',
        name: 'source.png',
        ref: 'uploaded.png',
        uploading: false,
      },
    ])
    expect(store.prompt.references).toHaveLength(1)
  })

  it('does not restore failed or expired uploads through stale editor history', () => {
    const store = useAgentComposerStore()
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    store.addAttachment({
      id: 'image',
      name: 'source.png',
      ref: '',
      uploading: true,
      previewUrl: 'blob:source',
    })
    store.referenceAttachment('image')
    const snapshot = store.prompt
    store.removeAttachment('image')
    store.updateAttachment('image', { ref: 'too-late.png', uploading: false })
    store.applyEditorPrompt(snapshot)
    expect(store.attachments).toEqual([])
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:source')
  })

  it('retains included previews after inline deletion and unmount', () => {
    const store = useAgentComposerStore()
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    store.addAttachment({
      id: 'first',
      name: 'first.png',
      ref: 'first.png',
      previewUrl: 'blob:first',
    })
    store.addAttachment({
      id: 'second',
      name: 'second.png',
      ref: 'second.png',
      previewUrl: 'blob:second',
    })
    store.referenceAttachment('first')
    store.removeReference('asset:first')
    expect(revoke).not.toHaveBeenCalled()
    store.releaseUnusedAssets()
    expect(revoke).not.toHaveBeenCalled()
    expect(store.attachments.map(({ id }) => id)).toEqual(['first', 'second'])
    store.removeAttachment('first')
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:first')
  })

  it('puts a re-added source back where it was removed from (BE-30191)', () => {
    const store = useAgentComposerStore()
    const add = (id: string, sourceKey: string) =>
      store.addAttachment({ id, name: 'frame.png', ref: id, sourceKey })
    add('a', 'file:a')
    add('b', 'file:b')
    add('c', 'file:c')
    store.removeAttachment('a')
    add('a2', 'file:a')
    expect(store.attachments.map(({ id }) => id)).toEqual(['a2', 'b', 'c'])
    store.removeAttachment('c')
    add('c2', 'file:c')
    expect(store.attachments.map(({ id }) => id)).toEqual(['a2', 'b', 'c2'])
    store.removeAttachment('a2')
    store.removeAttachment('b')
    add('a3', 'file:a')
    expect(store.attachments.map(({ id }) => id)).toEqual(['a3', 'c2'])
    add('d', 'file:d')
    expect(store.attachments.map(({ id }) => id)).toEqual(['a3', 'c2', 'd'])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26054#discussion_r5058364778
  it('keeps no slot or file for a chip it discards, but keeps the places anchored to it (BE-30191)', () => {
    const store = useAgentComposerStore()
    const add = (id: string, sourceKey: string) =>
      store.addAttachment({ id, name: 'frame.png', ref: id, sourceKey })
    add('a', 'file:a')
    add('b', 'file:b')
    add('c', 'file:c')
    store.recordAttachmentFile('b', new File(['b'], 'frame.png'))
    store.removeAttachment('a')
    store.discardAttachment('b')
    expect(store.removedSourceKeys()).toEqual(['file:a'])
    expect(store.removedSourceFiles()).toEqual([])
    add('a2', 'file:a')
    expect(store.attachments.map(({ id }) => id)).toEqual(['a2', 'c'])
    add('b2', 'file:b')
    expect(store.attachments.map(({ id }) => id)).toEqual(['a2', 'c', 'b2'])
  })

  // https://github.com/Comfy-Org/ComfyUI_frontend/pull/26054#discussion_r5058364766
  it.for([
    ['a', 'b', 'a', 'b'],
    ['a', 'b', 'b', 'a'],
    ['b', 'a', 'a', 'b'],
    ['b', 'a', 'b', 'a'],
  ] as const)(
    'restores adjacent removals in place: remove %s then %s, restore %s then %s (BE-30191)',
    ([firstRemoved, secondRemoved, firstRestored, secondRestored]) => {
      const store = useAgentComposerStore()
      const add = (id: string, sourceKey: string) =>
        store.addAttachment({ id, name: 'frame.png', ref: id, sourceKey })
      add('a', 'file:a')
      add('b', 'file:b')
      add('c', 'file:c')
      store.removeAttachment(firstRemoved)
      store.removeAttachment(secondRemoved)
      add(`${firstRestored}2`, `file:${firstRestored}`)
      add(`${secondRestored}2`, `file:${secondRestored}`)
      expect(store.attachments.map(({ sourceKey }) => sourceKey)).toEqual([
        'file:a',
        'file:b',
        'file:c',
      ])
    },
  )

  it("keeps a source's place when the derived chip after it goes too (BE-30191)", () => {
    const store = useAgentComposerStore()
    store.addAttachment({
      id: 'png',
      name: 'f.png',
      ref: 'png',
      sourceKey: 'file:png',
    })
    store.addAttachment({
      id: 'wf',
      name: 'f.json',
      ref: 'wf',
      sourceKey: 'derived-workflow:png',
    })
    store.addAttachment({
      id: 'end',
      name: 'e.png',
      ref: 'end',
      sourceKey: 'file:end',
    })
    store.removeAttachment('png')
    store.removeAttachment('wf')
    store.addAttachment({
      id: 'png2',
      name: 'f.png',
      ref: 'png2',
      sourceKey: 'file:png',
    })
    expect(store.attachments.map(({ id }) => id)).toEqual(['png2', 'end'])
  })

  it('keeps a place anchored to a chip that has no source key (BE-30191)', () => {
    const store = useAgentComposerStore()
    store.addAttachment({
      id: 'a',
      name: 'a.png',
      ref: 'a',
      sourceKey: 'file:a',
    })
    store.addAttachment({ id: 'asset', name: 'asset.png', ref: 'asset' })
    store.addAttachment({
      id: 'c',
      name: 'c.png',
      ref: 'c',
      sourceKey: 'file:c',
    })
    store.removeAttachment('a')
    store.removeAttachment('asset')
    store.addAttachment({
      id: 'a2',
      name: 'a.png',
      ref: 'a2',
      sourceKey: 'file:a',
    })
    expect(store.attachments.map(({ id }) => id)).toEqual(['a2', 'c'])
  })

  it('keeps the place of a removed source with its own draft (BE-30191)', () => {
    const store = useAgentComposerStore()
    const add = (id: string, sourceKey: string) =>
      store.addAttachment({ id, name: 'frame.png', ref: id, sourceKey })
    store.activateDraft('a')
    add('x', 'file:x')
    add('y', 'file:y')
    store.removeAttachment('x')
    store.activateDraft('b')
    add('bx', 'file:x')
    store.removeAttachment('bx')
    store.clearDraft()
    store.activateDraft('a')
    expect(store.removedSourceKeys()).toEqual(['file:x'])
    add('x2', 'file:x')
    expect(store.attachments.map(({ id }) => id)).toEqual(['x2', 'y'])
  })

  it('releases excluded previews when replacing the tray and rejects late updates', () => {
    const store = useAgentComposerStore()
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    store.addAttachment({
      id: 'old',
      name: 'old.png',
      ref: 'old.png',
      previewUrl: 'blob:old',
    })
    store.referenceAttachment('old')
    const oldPrompt = store.prompt
    store.replaceDraft({
      text: 'New draft',
      workflowReferences: [],
      attachments: [
        { id: 'new', name: 'new.png', ref: 'new.png', previewUrl: 'blob:new' },
      ],
    })
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:old')
    store.updateAttachment('old', { previewUrl: 'blob:late' })
    expect(revoke).toHaveBeenLastCalledWith('blob:late')
    store.applyEditorPrompt({ ...oldPrompt, text: 'Keep typing' })
    expect(store.prompt).toEqual({ text: 'Keep typing', references: [] })
    expect(store.attachments.map(({ id }) => id)).toEqual(['new'])
    expect(revoke).not.toHaveBeenCalledWith('blob:new')
  })

  it('retains included media until replacement/removal and rejects late object URLs', () => {
    const store = useAgentComposerStore()
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    store.addAttachment({
      id: 'video',
      name: 'clip.mp4',
      ref: '',
      mediaUrl: 'blob:video',
    })
    store.referenceAttachment('video')
    store.removeReference('asset:video')
    store.releaseUnusedAssets()
    expect(revoke).not.toHaveBeenCalled()
    store.updateAttachment('video', { mediaUrl: '/clip.mp4', ref: 'clip.mp4' })
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:video')
    store.updateAttachment('video', { mediaUrl: 'blob:replacement' })
    store.removeAttachment('video')
    store.updateAttachment('video', { mediaUrl: 'blob:late' })
    expect(revoke.mock.calls).toEqual([
      ['blob:video'],
      ['blob:replacement'],
      ['blob:late'],
    ])
    expect(store.attachments).toEqual([])
  })

  it('releases a shared blob only after both its image and media uses end', () => {
    const store = useAgentComposerStore()
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    store.addAttachment({
      id: 'video',
      name: 'clip.mp4',
      ref: '',
      previewUrl: 'blob:shared',
      mediaUrl: 'blob:shared',
    })
    store.updateAttachment('video', { previewUrl: undefined })
    expect(revoke).not.toHaveBeenCalled()
    store.removeAttachment('video')
    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:shared')
  })

  it('rejects node history from a different target even when node IDs collide', () => {
    const store = useAgentComposerStore()
    store.setNodeScope('workflow-A')
    store.setNodes([{ id: '12', title: 'Source node' }])
    const snapshot = store.prompt
    const epoch = store.promptEpoch
    store.setNodeScope('workflow-B')
    expect(store.promptEpoch).toBeGreaterThan(epoch)
    store.applyEditorPrompt(snapshot)
    expect(store.nodes).toEqual([])
    store.setNodes([{ id: '12', title: 'Other node' }])
    expect(store.nodes).toEqual([{ id: '12', title: 'Other node' }])
  })

  it('keeps an edited workflow-reference draft when a late target restore changes scope', () => {
    const store = useAgentComposerStore()
    store.replacePrompt({
      text: 'Before  between  after',
      workflowReferences: [
        { id: 'wf-1', name: 'Unsaved Workflow', textOffset: 7 },
        { id: 'wf-2', name: 'Unsaved Workflow (2)', textOffset: 16 },
      ],
    })
    const epoch = store.promptEpoch
    const draft = store.prompt
    store.setNodeScope('workflows/Unsaved Workflow (3).json')
    expect(store.promptEpoch).toBe(epoch)
    expect(store.prompt).toEqual(draft)
  })
})

describe('composer draft reset (PM-1331)', () => {
  // insertComposerReference (composerPrompt.ts) pads an empty `prompt.text`
  // with a literal space on first insert. setNodes() now resets `text` to
  // `''` once the last reference is removed and the leftover text is
  // whitespace-only, so the draft reports empty again.
  it('clears the draft once the only node reference is removed from an empty composer', () => {
    const store = useAgentComposerStore()
    store.setNodeScope('workflow-A')
    store.setNodes([{ id: '1', title: 'KSampler' }])
    expect(store.draft).toBe(' ')

    store.setNodes([])

    expect(store.nodes).toEqual([])
    expect(store.draft).toBe('')
  })
})

describe('composer draft presence', () => {
  type ComposerStore = ReturnType<typeof useAgentComposerStore>

  it.for([
    { draft: 'empty', fill: () => {}, expected: false },
    {
      draft: 'whitespace only',
      fill: (store: ComposerStore) => store.setText('  \n '),
      expected: false,
    },
    {
      draft: 'text',
      fill: (store: ComposerStore) => store.setText('make it blue'),
      expected: true,
    },
    {
      draft: 'an attachment',
      fill: (store: ComposerStore) =>
        store.addAttachment({ id: 'a-1', name: 'cat.png', ref: 'cat.png' }),
      expected: true,
    },
    {
      draft: 'a node reference',
      fill: (store: ComposerStore) => {
        store.setNodeScope('workflow-A')
        store.setNodes([{ id: '1', title: 'KSampler' }])
      },
      expected: true,
    },
    {
      draft: 'a workflow reference',
      fill: (store: ComposerStore) =>
        store.setWorkflowReferences([
          { id: 'wf-portrait', name: 'portrait', textOffset: 0 },
        ]),
      expected: true,
    },
    {
      draft: 'a skill reference',
      fill: (store: ComposerStore) => {
        store.setSkillScope('workspace-a')
        store.restorePrompt({
          text: ' ',
          references: [
            {
              kind: 'skill',
              name: 'portrait',
              description: '',
              scope: 'workspace-a',
              textOffset: 0,
            },
          ],
        })
      },
      expected: true,
    },
  ])('reports $draft as a draft: $expected', ({ fill, expected }) => {
    const store = useAgentComposerStore()
    fill(store)
    expect(store.hasDraft).toBe(expected)
  })
})

describe('composer drafts per chat', () => {
  const catImage = {
    id: 'a-1',
    name: 'cat.png',
    ref: 'cat.png',
    previewUrl: 'blob:cat',
  }

  it('PD-01 PD-02: keeps the draft of the chat it leaves and gives it back when that chat is active again', () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.setText('make it blue')

    store.activateDraft('blank:tab-b')
    expect(store.hasDraft).toBe(false)
    expect(store.draft).toBe('')

    store.activateDraft('thread:a')
    expect(store.draft).toBe('make it blue')
  })

  it('gives text typed before any chat was active to the first chat', () => {
    const store = useAgentComposerStore()
    store.setText('typed first')

    store.activateDraft('thread:a')

    expect(store.draft).toBe('typed first')
  })

  it('PD-08: does not keep a whitespace-only draft', () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.setText('  \n ')

    store.activateDraft('thread:b')
    store.activateDraft('thread:a')

    expect(store.draft).toBe('')
    expect(store.hasDraft).toBe(false)
  })

  it('PD-02: keeps workflow references with their place in the text', () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.setText('Use  as the style')
    store.setWorkflowReferences([
      { id: 'wf-portrait', name: 'portrait', textOffset: 4 },
    ])

    store.activateDraft('thread:b')
    store.activateDraft('thread:a')

    expect(store.prompt).toEqual({
      text: 'Use  as the style',
      references: [
        {
          kind: 'workflow',
          id: 'wf-portrait',
          name: 'portrait',
          textOffset: 4,
        },
      ],
    })
  })

  it('PD-02: keeps an error chip with its chat', () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.setErrorContext({
      scope: 'card',
      count: 1,
      label: 'Execution failed',
      severity: 'error',
      problems: [{ category: 'execution_failure', message: 'boom' }],
    })

    store.activateDraft('thread:b')
    expect(store.errorContext).toBeNull()
    store.activateDraft('thread:a')

    expect(store.errorContext?.label).toBe('Execution failed')
    expect(store.promptOrigin).toBe('error_context')
  })

  it('drops node references, which belong to the canvas selection', () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.setNodeScope('workflow-A')
    store.setNodes([{ id: '1', title: 'KSampler' }])
    store.setText(`${store.draft}make it blue`)
    expect(store.nodes).toHaveLength(1)

    store.activateDraft('thread:b')
    store.activateDraft('thread:a')

    expect(store.nodes).toEqual([])
    expect(store.draft).toContain('make it blue')
  })

  it('does not keep a draft that only held node references', () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.setNodeScope('workflow-A')
    store.setNodes([{ id: '1', title: 'KSampler' }])

    store.activateDraft('thread:b')
    store.activateDraft('thread:a')

    expect(store.hasDraft).toBe(false)
    expect(store.draft).toBe('')
  })

  it('PD-12: keeps the attachments of the chat it leaves and their previews until the draft is gone', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.addAttachment(catImage)

    store.activateDraft('thread:b')
    store.releaseUnusedAssets()
    expect(store.attachments).toEqual([])
    expect(revoke).not.toHaveBeenCalled()

    store.activateDraft('thread:a')
    expect(store.attachments).toEqual([catImage])
    expect(store.hasDraft).toBe(true)
  })

  it('PD-12 UQ-04: lets a kept draft finish uploading while another chat is open', () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.addAttachment({
      id: 'a-1',
      name: 'cat.png',
      ref: '',
      uploading: true,
    })

    store.activateDraft('thread:b')
    store.updateAttachment('a-1', { ref: 'uploaded.png', uploading: false })
    expect(store.attachments).toEqual([])
    store.activateDraft('thread:a')

    expect(store.attachments).toEqual([
      { id: 'a-1', name: 'cat.png', ref: 'uploaded.png', uploading: false },
    ])
  })

  it('PD-12: drops a file of a kept draft whose upload failed, and keeps the rest of the draft', () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.setText('make it blue')
    store.addAttachment({
      id: 'a-1',
      name: 'cat.png',
      ref: '',
      uploading: true,
    })

    store.activateDraft('thread:b')
    store.removeAttachment('a-1')
    store.activateDraft('thread:a')

    expect(store.attachments).toEqual([])
    expect(store.draft).toBe('make it blue')
  })

  it('PD-10: keeps the draft with its chat when a blank chat becomes a thread', () => {
    const store = useAgentComposerStore()
    store.activateDraft('blank:tab-a')
    store.setText('typed while the first message was accepted')

    store.rekeyDraft('blank:tab-a', 'thread:new')
    store.activateDraft('thread:new')
    expect(store.draft).toBe('typed while the first message was accepted')

    store.activateDraft('blank:tab-a')
    expect(store.draft).toBe('')
    store.activateDraft('thread:new')
    expect(store.draft).toBe('typed while the first message was accepted')
  })

  it('PD-13: discards the draft of a chat that is deleted, and releases its previews', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.setText('make it blue')
    store.addAttachment(catImage)
    store.activateDraft('thread:b')

    store.discardDraft('thread:a')

    expect(revoke).toHaveBeenCalledExactlyOnceWith('blob:cat')
    store.activateDraft('thread:a')
    expect(store.hasDraft).toBe(false)
  })

  it('PD-13: clears the draft of the chat that is open when that chat is discarded', () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.setText('make it blue')

    store.discardDraft('thread:a')

    expect(store.hasDraft).toBe(false)
  })

  function seedDrafts(
    store: ReturnType<typeof useAgentComposerStore>,
    keys: readonly string[],
  ): void {
    for (const key of keys) {
      store.activateDraft(key)
      store.setText(`draft ${key}`)
    }
  }

  it('PD-15: keeps the drafts of the twenty most recently left chats', () => {
    const store = useAgentComposerStore()
    seedDrafts(
      store,
      Array.from({ length: 21 }, (_, chat) => `thread:${chat}`),
    )
    store.activateDraft('thread:other')

    store.activateDraft('thread:0')
    expect(store.hasDraft).toBe(false)
    store.activateDraft('thread:1')
    expect(store.draft).toBe('draft thread:1')
    store.activateDraft('thread:20')
    expect(store.draft).toBe('draft thread:20')
  })

  it('preserves the oldest kept draft and its attachment when returning to it from a nonempty active draft at the twenty-draft limit', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const store = useAgentComposerStore()
    store.activateDraft('thread:0')
    store.setText('oldest draft')
    store.addAttachment({
      id: 'att-oldest',
      name: 'oldest.png',
      ref: 'oldest.png',
      previewUrl: 'blob:oldest',
    })
    seedDrafts(
      store,
      Array.from({ length: 20 }, (_, offset) => `thread:${offset + 1}`),
    )

    store.activateDraft('thread:0')

    expect(store.draft).toBe('oldest draft')
    expect(store.attachments.map(({ id }) => id)).toEqual(['att-oldest'])
    expect(revoke).not.toHaveBeenCalledWith('blob:oldest')

    store.activateDraft('thread:20')
    expect(store.draft).toBe('draft thread:20')
    revoke.mockRestore()
  })

  it('does not overwrite a newer kept draft when restoring a withdrawn snapshot off screen', () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.setText('newer text typed on a')
    store.activateDraft('thread:b')

    store.restoreKeptDraftSnapshot('thread:a', {
      prompt: { text: 'older withdrawn text', references: [] },
      attachments: [],
      nodes: [],
      targetInstanceId: null,
      promptOrigin: 'typed',
      starterPrompt: null,
    })

    store.activateDraft('thread:a')
    expect(store.draft).toBe('newer text typed on a')
  })

  it('PD-09: does not bring a sent message back when its chat is active again', () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.setText('make it blue')
    const id = store.startGateHold('cm-1', {
      prompt: store.prompt,
      attachments: [],
      nodes: [],
      targetInstanceId: 'inst-target',
      promptOrigin: 'typed',
      starterPrompt: null,
    })
    store.releaseGateHold(id)

    store.activateDraft('thread:b')
    store.activateDraft('thread:a')

    expect(store.hasDraft).toBe(false)
  })

  it('T1-13: rekeys a kept draft and inserts a saved workflow reference into the origin draft after switching away', () => {
    const store = useAgentComposerStore()
    store.activateDraft('blank:tab-a')
    store.setText('Use @ after')
    const captured = store.captureReferenceInsertion(4, 5)
    expect(store.isCapturedInsertionLive(captured)).toBe(true)

    store.activateDraft('thread:b')
    store.setText('on b')
    expect(store.isCapturedInsertionLive(captured)).toBe(false)

    store.insertWorkflowReferenceInDraft(captured, {
      id: 'wf-ref',
      name: 'Ref workflow',
    })
    expect(store.draft).toBe('on b')
    expect(store.workflowReferences).toEqual([])

    store.rekeyDraft('blank:tab-a', 'thread:a')
    store.activateDraft('thread:a')
    expect(store.draft).toBe('Use  after')
    expect(store.workflowReferences).toEqual([
      { id: 'wf-ref', name: 'Ref workflow', textOffset: 4 },
    ])
  })

  it('inserts a workflow reference into the active draft after a tab round-trip back to it', () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.setText('Use @ after')
    const captured = store.captureReferenceInsertion(4, 5)

    store.activateDraft('thread:b')
    store.activateDraft('thread:a')
    expect(store.isCapturedInsertionLive(captured)).toBe(false)

    store.insertWorkflowReferenceInDraft(captured, {
      id: 'wf-roundtrip',
      name: 'Roundtrip',
    })
    expect(store.workflowReferences).toEqual([
      { id: 'wf-roundtrip', name: 'Roundtrip', textOffset: 4 },
    ])
  })

  it('resolves a captured reference target across a blank-to-thread rekey', () => {
    const store = useAgentComposerStore()
    store.activateDraft('blank:tab-a')
    store.setText('Use @ after')
    const captured = store.captureReferenceInsertion(4, 5)

    store.rekeyDraft('blank:tab-a', 'thread:a')
    expect(store.isCapturedInsertionLive(captured)).toBe(true)

    store.activateDraft('thread:b')
    store.insertWorkflowReferenceInDraft(captured, {
      id: 'wf-rekeyed',
      name: 'Rekeyed',
    })
    expect(store.workflowReferences).toEqual([])

    store.activateDraft('thread:a')
    expect(store.workflowReferences).toEqual([
      { id: 'wf-rekeyed', name: 'Rekeyed', textOffset: 4 },
    ])
  })

  it('keeps workflow reference insertions on a reused blank draft key instead of redirecting to the old thread', () => {
    const store = useAgentComposerStore()
    store.activateDraft('blank:tab-a')
    store.setText('old thread draft')

    store.rekeyDraft('blank:tab-a', 'thread:a')
    store.activateDraft('blank:tab-a')
    store.setText('Use @ after')
    const captured = store.captureReferenceInsertion(4, 5)

    expect(store.isCapturedInsertionLive(captured)).toBe(true)

    store.insertWorkflowReferenceInDraft(captured, {
      id: 'wf-fresh',
      name: 'Fresh workflow',
    })
    expect(store.workflowReferences).toEqual([
      { id: 'wf-fresh', name: 'Fresh workflow', textOffset: 4 },
    ])

    store.activateDraft('thread:a')
    expect(store.draft).toBe('old thread draft')
    expect(store.workflowReferences).toEqual([])
  })

  it('releases unused attachment assets when evicting the oldest kept draft', () => {
    const revoke = vi.spyOn(URL, 'revokeObjectURL').mockImplementation(() => {})
    const store = useAgentComposerStore()
    store.activateDraft('thread:0')
    store.addAttachment({
      id: 'att-evicted',
      name: 'evicted.png',
      ref: 'evicted.png',
      previewUrl: 'blob:evicted',
    })

    seedDrafts(
      store,
      Array.from({ length: 21 }, (_, offset) => `thread:${offset + 1}`),
    )
    store.activateDraft('thread:22')

    expect(revoke).toHaveBeenCalledWith('blob:evicted')
    revoke.mockRestore()
  })

  it('keeps how a draft started, so a chip stays a chip', () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.setText('Make it blue')
    store.markSuggestedPrompt()

    store.activateDraft('thread:b')
    expect(store.promptOrigin).toBe('typed')
    store.activateDraft('thread:a')

    expect(store.promptOrigin).toBe('suggestion')
  })
})

describe('composer draft persistence (PM-2002)', () => {
  async function reloadPage() {
    await nextTick()
    const store = useAgentComposerStore()
    store.$dispose()
    delete getActivePinia()?.state.value[store.$id]
    return useAgentComposerStore()
  }

  it("keeps each chat's unsent draft across a reload, not just the open one", async () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.trackDraftThread('a')
    store.setText('only for a')
    await nextTick()
    store.activateDraft('thread:b')
    store.trackDraftThread('b')
    store.setText('only for b')

    const reloaded = await reloadPage()
    reloaded.activateDraft('thread:b')
    reloaded.trackDraftThread('b')
    expect(reloaded.draft).toBe('only for b')

    reloaded.activateDraft('thread:a')
    reloaded.trackDraftThread('a')
    expect(reloaded.draft).toBe('only for a')
  })

  it('restores a blank-tab draft typed before switching tabs and reloading on the other tab', async () => {
    const store = useAgentComposerStore()
    store.activateDraft('blank:tab-a')
    store.trackDraftThread(null, 'workflows/a.json')
    store.setText('Draft on workflow A')
    await nextTick()
    store.activateDraft('blank:tab-b')
    store.trackDraftThread(null, 'workflows/b.json')
    expect(store.hasDraft).toBe(false)

    const reloadedOnB = await reloadPage()
    reloadedOnB.activateDraft('blank:tab-b')
    reloadedOnB.trackDraftThread(null, 'workflows/b.json')
    expect(reloadedOnB.hasDraft).toBe(false)
    await nextTick()

    reloadedOnB.activateDraft('blank:tab-a')
    reloadedOnB.trackDraftThread(null, 'workflows/a.json')
    expect(reloadedOnB.draft).toBe('Draft on workflow A')
  })

  it('moves a saved new-chat draft to the thread that chat became, so the new-chat screen does not restore it', async () => {
    const store = useAgentComposerStore()
    store.activateDraft('blank:tab-a')
    store.trackDraftThread(null, 'workflows/a.json')
    store.setText('typed after the first send')
    await nextTick()
    store.activateDraft('blank:tab-b')
    store.trackDraftThread(null, 'workflows/b.json')
    await nextTick()
    store.rekeyDraft('blank:tab-a', 'thread:th-a')
    store.rekeySavedDraft('blank:tab-a', 'thread:th-a', 'th-a')

    const reloaded = await reloadPage()
    reloaded.activateDraft('blank:tab-a')
    reloaded.trackDraftThread(null, 'workflows/a.json')
    expect(reloaded.hasDraft).toBe(false)

    reloaded.activateDraft('thread:th-a')
    reloaded.trackDraftThread('th-a')
    expect(reloaded.draft).toBe('typed after the first send')
  })

  it('saves an edit made in the same tick as switching chats', async () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.trackDraftThread('a')
    store.setText('typed then switched at once')
    store.activateDraft('thread:b')
    store.trackDraftThread('b')

    const reloaded = await reloadPage()
    reloaded.activateDraft('thread:a')
    reloaded.trackDraftThread('a')
    expect(reloaded.draft).toBe('typed then switched at once')
  })

  it("keeps a newer new chat's draft on the tab when an older pending new chat becomes a thread", async () => {
    const store = useAgentComposerStore()
    store.activateDraft('blank:1')
    store.trackDraftThread(null, 'workflows/a.json')
    store.setText('first message')
    await nextTick()
    store.clearDraft()
    store.activateDraft('blank:2')
    store.trackDraftThread(null, 'workflows/a.json')
    store.setText('typed in the newer new chat')
    await nextTick()

    store.rekeyDraft('blank:1', 'thread:th-1')
    store.rekeySavedDraft('blank:1', 'thread:th-1', 'th-1')

    const reloaded = await reloadPage()
    reloaded.activateDraft('thread:th-1')
    reloaded.trackDraftThread('th-1')
    expect(reloaded.hasDraft).toBe(false)

    reloaded.activateDraft('blank:3')
    reloaded.trackDraftThread(null, 'workflows/a.json')
    expect(reloaded.draft).toBe('typed in the newer new chat')
  })

  it('moves a new-chat draft to the new path when its tab is saved under another name', async () => {
    const store = useAgentComposerStore()
    store.activateDraft('blank:tab-a')
    store.trackDraftThread(null, 'workflows/Unsaved Workflow.json')
    store.setText('draft before saving')
    await nextTick()
    store.trackDraftThread(null, 'workflows/my-flow.json')

    const reloaded = await reloadPage()
    reloaded.activateDraft('blank:tab-new')
    reloaded.trackDraftThread(null, 'workflows/Unsaved Workflow.json')
    expect(reloaded.hasDraft).toBe(false)

    reloaded.activateDraft('blank:tab-a')
    reloaded.trackDraftThread(null, 'workflows/my-flow.json')
    expect(reloaded.draft).toBe('draft before saving')
  })

  it('saves background changes to a chat that is not on screen', async () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.trackDraftThread('a')
    store.setText('Use @ after')
    const captured = store.captureReferenceInsertion(4, 5)
    store.activateDraft('thread:b')
    store.trackDraftThread('b')
    store.insertWorkflowReferenceInDraft(captured, {
      id: 'wf-ref',
      name: 'Ref workflow',
    })
    store.activateDraft('thread:c')
    store.trackDraftThread('c')
    store.activateDraft('thread:b')
    store.trackDraftThread('b')
    store.restoreKeptDraftSnapshot('thread:c', {
      prompt: { text: 'withdrawn send', references: [] },
      attachments: [],
      nodes: [],
      targetInstanceId: null,
      promptOrigin: 'typed',
      starterPrompt: null,
    })

    const reloaded = await reloadPage()
    reloaded.activateDraft('thread:a')
    reloaded.trackDraftThread('a')
    expect(reloaded.draft).toBe('Use  after')
    expect(reloaded.workflowReferences).toEqual([
      { id: 'wf-ref', name: 'Ref workflow', textOffset: 4 },
    ])
    reloaded.activateDraft('thread:c')
    reloaded.trackDraftThread('c')
    expect(reloaded.draft).toBe('withdrawn send')
  })

  it('restores a thread draft saved in the older single-draft format', async () => {
    localStorage.setItem(
      StorageKeys.agentComposerDraft(getWorkspaceId()),
      JSON.stringify({
        threadId: 'th-legacy',
        text: 'saved by an older build',
        workflowReferences: [],
      }),
    )
    const store = useAgentComposerStore()
    store.activateDraft('thread:th-legacy')
    store.trackDraftThread('th-legacy')
    expect(store.draft).toBe('saved by an older build')
  })

  it('keeps only the 20 most recently saved chat drafts', async () => {
    const store = useAgentComposerStore()
    for (let i = 0; i <= 20; i++) {
      store.activateDraft(`thread:t${i}`)
      store.trackDraftThread(`t${i}`)
      store.setText(`draft ${i}`)
    }
    store.activateDraft('thread:other')
    store.trackDraftThread('other')

    const reloaded = await reloadPage()
    reloaded.activateDraft('thread:t0')
    reloaded.trackDraftThread('t0')
    expect(reloaded.hasDraft).toBe(false)
    reloaded.activateDraft('thread:t1')
    reloaded.trackDraftThread('t1')
    expect(reloaded.draft).toBe('draft 1')
    reloaded.activateDraft('thread:t20')
    reloaded.trackDraftThread('t20')
    expect(reloaded.draft).toBe('draft 20')
  })

  it('forgets a background chat draft once the chat is cleared or discarded', async () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.trackDraftThread('a')
    store.setText('draft for a')
    await nextTick()
    store.activateDraft('thread:b')
    store.trackDraftThread('b')
    store.setText('draft for b')
    await nextTick()
    store.discardSavedDraftForThread('a')

    const reloaded = await reloadPage()
    reloaded.activateDraft('thread:a')
    reloaded.trackDraftThread('a')
    expect(reloaded.hasDraft).toBe(false)

    reloaded.activateDraft('thread:b')
    reloaded.trackDraftThread('b')
    expect(reloaded.draft).toBe('draft for b')
    reloaded.clearDraft()

    const reloadedAgain = await reloadPage()
    reloadedAgain.trackDraftThread('b')
    expect(reloadedAgain.hasDraft).toBe(false)
  })

  it('tracks an error report only while its attachment remains in the draft', () => {
    const store = useAgentComposerStore()
    const chipId = store.setErrorContext(
      buildEntryPointContext('job_failure', {
        label: 'Failed job',
        problems: [{ message: 'boom' }],
      }),
      'Why did this fail?',
    )
    store.addAttachment({
      id: 'report',
      name: 'report.md',
      ref: 'report.md',
    })
    expect(store.errorReportAttached).toBe(false)

    store.updateAttachment('report', { errorReportChipId: chipId })
    expect(store.errorReportAttached).toBe(true)

    store.removeAttachment('report')
    expect(store.errorReportAttached).toBe(false)
    expect(store.errorContext).not.toBeNull()
  })

  it('does not associate an earlier report with a replacement error chip', () => {
    const store = useAgentComposerStore()
    const chipId = store.setErrorContext(
      buildEntryPointContext('job_failure', {
        label: 'Failed job',
        problems: [{ message: 'first failure' }],
      }),
      'Why did this fail?',
    )
    store.addAttachment({
      id: 'report',
      name: 'report.md',
      ref: 'report.md',
      errorReportChipId: chipId,
    })
    expect(store.errorReportAttached).toBe(true)

    store.setErrorContext(
      buildEntryPointContext('job_failure', {
        label: 'Failed job',
        problems: [{ message: 'second failure' }],
      }),
      'Why did this fail again?',
    )
    expect(store.attachments).toHaveLength(1)
    expect(store.errorReportAttached).toBe(false)
  })

  it('does not save an untouched entry point ask without its chip', async () => {
    const store = useAgentComposerStore()
    store.trackDraftThread('a')
    store.setErrorContext(
      buildEntryPointContext('job_failure', {
        label: 'Failed job',
        problems: [{ message: 'boom' }],
      }),
      'Why did this fail?',
    )

    const reloaded = await reloadPage()
    reloaded.trackDraftThread('a')

    expect(reloaded.hasDraft).toBe(false)
  })

  it('does not save an untouched ask for a chat left in the background', async () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.trackDraftThread('a')
    store.setErrorContext(
      buildEntryPointContext('job_failure', {
        label: 'Failed job',
        problems: [{ message: 'boom' }],
      }),
      'Why did this fail?',
    )
    await nextTick()
    store.activateDraft('thread:b')
    store.trackDraftThread('b')
    await nextTick()

    const reloaded = await reloadPage()
    reloaded.activateDraft('thread:a')
    reloaded.trackDraftThread('a')

    expect(reloaded.draft).not.toContain('Why did this fail?')
  })

  it('keeps the rest of the draft when an untouched ask is left out of the save', async () => {
    const store = useAgentComposerStore()
    store.trackDraftThread('a')
    store.applyEditorPrompt({
      text: '',
      references: [
        {
          kind: 'workflow',
          id: 'wf-portrait',
          name: 'portrait',
          textOffset: 0,
        },
      ],
    })
    store.setErrorContext(
      buildEntryPointContext('job_failure', {
        label: 'Failed job',
        problems: [{ message: 'boom' }],
      }),
      'Why did this fail?',
    )

    const reloaded = await reloadPage()
    reloaded.trackDraftThread('a')

    expect(reloaded.draft).not.toContain('Why did this fail?')
    expect(reloaded.prompt.references).toMatchObject([
      { kind: 'workflow', id: 'wf-portrait' },
    ])
  })

  it('does not restore a draft into a different chat', async () => {
    const store = useAgentComposerStore()
    store.trackDraftThread('thread-a')
    store.setText('Only for thread A')

    const otherChat = await reloadPage()
    otherChat.trackDraftThread('thread-b')
    expect(otherChat.hasDraft).toBe(false)
  })

  it('restores text and workflow references, dropping node references and attachments', async () => {
    const store = useAgentComposerStore()
    store.trackDraftThread('thread-a')
    store.setText('Use  as the style')
    store.setWorkflowReferences([
      { id: 'wf-portrait', name: 'portrait', textOffset: 4 },
    ])
    store.setNodeScope('tab-1')
    store.setNodes([{ id: '7', title: 'KSampler' }])
    store.addAttachment({ id: 'a-1', name: 'cat.png', ref: 'cat.png' })
    const text = store.draft

    const restored = await reloadPage()
    restored.trackDraftThread('thread-a')
    expect(restored.prompt).toEqual({
      text,
      references: [
        {
          kind: 'workflow',
          id: 'wf-portrait',
          name: 'portrait',
          textOffset: 4,
        },
      ],
    })
    expect(restored.attachments).toEqual([])
  })

  it.for([
    { threadId: null, text: null, workflowReferences: [] },
    { threadId: null, text: 'Hi', workflowReferences: null },
    { threadId: null, text: 'Hi', workflowReferences: [{ id: 'wf' }] },
    { threadId: null, text: 'Hi', workflowReferences: ['wf'] },
  ])(
    'discards a malformed saved draft %j and keeps the composer usable',
    async (saved) => {
      const key = StorageKeys.agentComposerDraft(getWorkspaceId())
      localStorage.setItem(key, JSON.stringify(saved))

      const store = useAgentComposerStore()
      expect(() => store.trackDraftThread(null)).not.toThrow()
      expect(store.hasDraft).toBe(false)
      await nextTick()
      expect(localStorage.getItem(key)).toBeNull()

      store.setText('Make it blue')
      expect(store.prompt).toEqual({ text: 'Make it blue', references: [] })
    },
  )

  it('restores an in-flight blank-chat send across reload and forgets it once accepted or cleared', async () => {
    const sent = useAgentComposerStore()
    sent.trackDraftThread(null)
    sent.setText('Make it blue')
    await nextTick()
    const id = sent.startGateHold('cm-1')
    sent.releaseGateHold(id)

    const reloadedDuringSend = await reloadPage()
    reloadedDuringSend.trackDraftThread(null)
    expect(reloadedDuringSend.draft).toBe('Make it blue')

    const acceptedId = reloadedDuringSend.startGateHold('cm-2')
    reloadedDuringSend.releaseGateHold(acceptedId)
    reloadedDuringSend.clearPendingSendDraft('cm-2')
    const afterAccept = await reloadPage()
    afterAccept.trackDraftThread(null)
    expect(afterAccept.hasDraft).toBe(false)

    afterAccept.setText('Make it red')
    await nextTick()
    afterAccept.clearDraft()
    const afterClear = await reloadPage()
    afterClear.trackDraftThread(null)
    expect(afterClear.hasDraft).toBe(false)
  })

  it('reconciles a reloaded in-flight thread send against hydrated history so it restores only when the server has no new copy', async () => {
    const sender = useAgentComposerStore()
    sender.trackDraftThread('thread-a')
    sender.setText('Repeat prompt')
    const gateId = sender.startGateHold('cm-1', undefined, {
      expectedText: 'Repeat prompt',
      knownTurnIds: ['turn-1'],
    })
    sender.releaseGateHold(gateId)
    expect(sender.hasDraft).toBe(false)

    const acceptedReload = await reloadPage()
    acceptedReload.trackDraftThread('thread-a')
    expect(acceptedReload.hasDraft).toBe(false)
    acceptedReload.reconcilePendingSendDraft('thread-a', [
      { turnId: 'turn-1', text: 'Repeat prompt' },
      { turnId: 'turn-2', text: 'Repeat prompt' },
    ])
    expect(acceptedReload.hasDraft).toBe(false)

    const senderDropped = await reloadPage()
    senderDropped.trackDraftThread('thread-a')
    senderDropped.setText('Repeat prompt')
    senderDropped.startGateHold('cm-2', undefined, {
      expectedText: 'Repeat prompt',
      knownTurnIds: ['turn-1'],
    })

    const droppedReload = await reloadPage()
    droppedReload.trackDraftThread('thread-a')
    expect(droppedReload.hasDraft).toBe(false)
    droppedReload.reconcilePendingSendDraft('thread-a', [
      { turnId: 'turn-1', text: 'Repeat prompt' },
    ])
    expect(droppedReload.draft).toBe('Repeat prompt')
  })

  it('matches a leading @workflow chip with preserved leading space and keeps in-flight backup when a follow-up draft is typed', async () => {
    const sender = useAgentComposerStore()
    sender.trackDraftThread('thread-a')
    sender.setText(' make it blue')
    sender.setWorkflowReferences([{ id: 'wf-1', name: 'Hero', textOffset: 0 }])
    const gateId = sender.startGateHold('cm-chip', undefined, {
      expectedText: ' make it blue',
      knownTurnIds: ['turn-1'],
    })
    sender.releaseGateHold(gateId)

    sender.setText('Follow-up draft')
    await nextTick()
    sender.clearDraft()
    await nextTick()

    const reloadedUnmatched = await reloadPage()
    reloadedUnmatched.trackDraftThread('thread-a')
    reloadedUnmatched.reconcilePendingSendDraft('thread-a', [
      { turnId: 'turn-1', text: 'Earlier' },
    ])
    expect(reloadedUnmatched.draft).toBe(' make it blue')
    expect(reloadedUnmatched.workflowReferences).toEqual([
      { id: 'wf-1', name: 'Hero', textOffset: 0 },
    ])

    const senderMatched = await reloadPage()
    senderMatched.trackDraftThread('thread-a')
    senderMatched.setText(' make it blue')
    senderMatched.setWorkflowReferences([
      { id: 'wf-1', name: 'Hero', textOffset: 0 },
    ])
    const matchedGateId = senderMatched.startGateHold('cm-chip', undefined, {
      expectedText: ' make it blue',
      knownTurnIds: ['turn-1'],
    })
    senderMatched.releaseGateHold(matchedGateId)
    senderMatched.setText('Follow-up draft')
    await nextTick()
    senderMatched.clearDraft()
    await nextTick()

    const reloaded = await reloadPage()
    reloaded.trackDraftThread('thread-a')
    reloaded.reconcilePendingSendDraft('thread-a', [
      { turnId: 'turn-1', text: 'Earlier' },
      { turnId: 'turn-2', text: '[Hero](workflow://wf-1) make it blue' },
    ])
    expect(reloaded.hasDraft).toBe(false)
  })

  it('preserves a background thread pending-send backup when reloading onto a different thread or blank tab', async () => {
    const sender = useAgentComposerStore()
    sender.trackDraftThread('thread-a', 'workflows/a.json')
    sender.setText('Dropped on thread A')
    sender.startGateHold('cm-bg-a', undefined, {
      tabPath: 'workflows/a.json',
      expectedText: 'Dropped on thread A',
      knownTurnIds: ['turn-1'],
    })

    const reloadedOnB = await reloadPage()
    reloadedOnB.trackDraftThread('thread-b', 'workflows/b.json')
    expect(reloadedOnB.hasDraft).toBe(false)

    reloadedOnB.activateDraft('thread:thread-a')
    reloadedOnB.trackDraftThread('thread-a', 'workflows/a.json')
    reloadedOnB.reconcilePendingSendDraft('thread-a', [
      { turnId: 'turn-1', text: 'Earlier' },
    ])
    expect(reloadedOnB.draft).toBe('Dropped on thread A')
  })

  it('defers a reloaded blank-tab pending-send backup across unknown/other tabs and restores it only onto its matching workflow tab', async () => {
    const sender = useAgentComposerStore()
    sender.trackDraftThread(null, 'workflows/a.json')
    sender.setText('Unsent on blank A')
    sender.startGateHold('cm-blank-a', undefined, {
      tabPath: 'workflows/a.json',
      expectedText: 'Unsent on blank A',
      knownTurnIds: [],
    })

    const reloadedBeforeTabs = await reloadPage()
    reloadedBeforeTabs.trackDraftThread(null, null)
    expect(reloadedBeforeTabs.hasDraft).toBe(false)

    reloadedBeforeTabs.activateDraft('blank:tab-b')
    reloadedBeforeTabs.trackDraftThread(null, 'workflows/b.json')
    expect(reloadedBeforeTabs.hasDraft).toBe(false)

    reloadedBeforeTabs.activateDraft('blank:tab-a')
    reloadedBeforeTabs.trackDraftThread(null, 'workflows/a.json')
    expect(reloadedBeforeTabs.draft).toBe('Unsent on blank A')
  })

  it('rebinds adopted blank-chat pending send backups to the created thread without leaking to later blank tabs', async () => {
    const first = useAgentComposerStore()
    first.trackDraftThread(null, 'workflows/a.json')
    first.holdPendingSendDraft('cm-failed', {
      tabPath: 'workflows/a.json',
      text: 'Failed before thread creation',
      expectedText: 'Failed before thread creation',
      workflowReferences: [],
    })

    first.rebindPendingSendDrafts(['cm-failed'], 'th-adopted', 'turn-accepted')

    const reloaded = await reloadPage()
    reloaded.trackDraftThread(null, 'workflows/a.json')
    expect(reloaded.hasDraft).toBe(false)

    reloaded.activateDraft('thread:th-adopted')
    reloaded.trackDraftThread('th-adopted', 'workflows/a.json')
    reloaded.reconcilePendingSendDraft('th-adopted', [
      { turnId: 'turn-accepted', text: 'Accepted thread starter' },
    ])

    expect(reloaded.draft).toBe('Failed before thread creation')
  })

  it('keeps an unmatched reload backup in storage without re-offering it mid-session when a draft already exists', async () => {
    const first = useAgentComposerStore()
    first.trackDraftThread('thread-a')
    first.holdPendingSendDraft('cm-unmatched', {
      text: 'Recover me later',
      expectedText: 'Recover me later',
      workflowReferences: [],
    })

    const reloaded = await reloadPage()
    reloaded.trackDraftThread('thread-a')
    reloaded.setText('User started typing')
    reloaded.reconcilePendingSendDraft('thread-a', [])

    expect(reloaded.draft).toBe('User started typing')

    reloaded.clearDraft()
    reloaded.reconcilePendingSendDraft('thread-a', [])
    expect(reloaded.hasDraft).toBe(false)

    const reloadedAgain = await reloadPage()
    reloadedAgain.trackDraftThread('thread-a')
    reloadedAgain.reconcilePendingSendDraft('thread-a', [])
    expect(reloadedAgain.draft).toBe('Recover me later')
  })

  it('removes only matched and restored reload backups while preserving older unmatched backups and other threads', async () => {
    const first = useAgentComposerStore()
    first.trackDraftThread('thread-b')
    first.holdPendingSendDraft('cm-other-thread', {
      text: 'Other thread prompt',
      expectedText: 'Other thread prompt',
      workflowReferences: [],
    })
    first.trackDraftThread('thread-a')
    first.holdPendingSendDraft('cm-matched', {
      text: 'Persisted prompt',
      expectedText: 'Persisted prompt',
      workflowReferences: [],
    })
    first.holdPendingSendDraft('cm-older-unmatched', {
      text: 'Older failed prompt',
      expectedText: 'Older failed prompt',
      workflowReferences: [],
    })
    first.holdPendingSendDraft('cm-latest-unmatched', {
      text: 'Latest failed prompt',
      expectedText: 'Latest failed prompt',
      workflowReferences: [],
    })

    const reloaded = await reloadPage()
    reloaded.trackDraftThread('thread-a')
    reloaded.reconcilePendingSendDraft('thread-a', [
      { turnId: 'turn-1', text: 'Persisted prompt' },
    ])
    expect(reloaded.draft).toBe('Latest failed prompt')

    reloaded.clearDraft()
    await nextTick()

    const reloadedAgain = await reloadPage()
    reloadedAgain.trackDraftThread('thread-a')
    reloadedAgain.reconcilePendingSendDraft('thread-a', [
      { turnId: 'turn-1', text: 'Persisted prompt' },
    ])
    expect(reloadedAgain.draft).toBe('Older failed prompt')

    reloadedAgain.clearDraft()
    await nextTick()

    const reloadedAfterMatchedRemoved = await reloadPage()
    reloadedAfterMatchedRemoved.trackDraftThread('thread-a')
    reloadedAfterMatchedRemoved.reconcilePendingSendDraft('thread-a', [])
    expect(reloadedAfterMatchedRemoved.hasDraft).toBe(false)

    const reloadedOtherThread = await reloadPage()
    reloadedOtherThread.trackDraftThread('thread-b')
    reloadedOtherThread.reconcilePendingSendDraft('thread-b', [])
    expect(reloadedOtherThread.draft).toBe('Other thread prompt')
  })

  it('keeps unrestored blank-chat reload backups in storage when a draft exists or multiple backups are saved', async () => {
    const first = useAgentComposerStore()
    first.trackDraftThread(null)
    first.holdPendingSendDraft('cm-blank-1', {
      text: 'Earlier blank prompt',
      expectedText: 'Earlier blank prompt',
      workflowReferences: [],
    })
    first.holdPendingSendDraft('cm-blank-2', {
      text: 'Latest blank prompt',
      expectedText: 'Latest blank prompt',
      workflowReferences: [],
    })
    first.setText('Typed draft')

    const reloadedWithDraft = await reloadPage()
    reloadedWithDraft.trackDraftThread(null)
    expect(reloadedWithDraft.draft).toBe('Typed draft')

    reloadedWithDraft.clearDraft()
    await nextTick()

    const reloadedFirst = await reloadPage()
    reloadedFirst.trackDraftThread(null)
    expect(reloadedFirst.draft).toBe('Latest blank prompt')

    reloadedFirst.clearDraft()
    await nextTick()

    const reloadedSecond = await reloadPage()
    reloadedSecond.trackDraftThread(null)
    expect(reloadedSecond.draft).toBe('Earlier blank prompt')
  })

  it('batch-rebinds multiple adopted blank-chat backups and preserves each across reload even when text matches the starter', async () => {
    const first = useAgentComposerStore()
    first.trackDraftThread(null)
    first.holdPendingSendDraft('cm-fail-1', {
      text: 'Accepted thread starter',
      expectedText: 'Accepted thread starter',
      workflowReferences: [],
    })
    first.holdPendingSendDraft('cm-fail-2', {
      text: 'Second failed prompt',
      expectedText: 'Second failed prompt',
      workflowReferences: [],
    })

    first.rebindPendingSendDrafts(
      ['cm-fail-1', 'cm-fail-2'],
      'th-adopted',
      'turn-accepted',
    )

    const reloaded = await reloadPage()
    reloaded.trackDraftThread('th-adopted')
    reloaded.reconcilePendingSendDraft('th-adopted', [
      { turnId: 'turn-accepted', text: 'Accepted thread starter' },
    ])
    expect(reloaded.draft).toBe('Second failed prompt')

    reloaded.clearDraft()
    await nextTick()

    const reloadedSecond = await reloadPage()
    reloadedSecond.trackDraftThread('th-adopted')
    reloadedSecond.reconcilePendingSendDraft('th-adopted', [
      { turnId: 'turn-accepted', text: 'Accepted thread starter' },
    ])
    expect(reloadedSecond.draft).toBe('Accepted thread starter')
  })

  it('transfers pending send backups to a retried clientMessageId and threadId', async () => {
    const first = useAgentComposerStore()
    first.trackDraftThread(null)
    first.holdPendingSendDraft('cm-old', {
      text: 'Retried message',
      expectedText: 'Retried message',
      workflowReferences: [],
    })

    first.transferPendingSendDraft('cm-old', 'cm-new', 'th-retried')
    first.clearPendingSendDraft('cm-old')

    const reloaded = await reloadPage()
    reloaded.trackDraftThread('th-retried')
    reloaded.reconcilePendingSendDraft('th-retried', [])

    expect(reloaded.draft).toBe('Retried message')
  })

  it('restores a saved blank draft only onto its own workflow tab and ignores legacy blank drafts without a tab path', async () => {
    const sender = useAgentComposerStore()
    sender.trackDraftThread(null, 'workflows/a.json')
    sender.setText('Draft on workflow A')
    await nextTick()

    const reloadedOnB = await reloadPage()
    reloadedOnB.trackDraftThread(null, null)
    expect(reloadedOnB.hasDraft).toBe(false)

    reloadedOnB.activateDraft('blank:tab-b')
    reloadedOnB.trackDraftThread(null, 'workflows/b.json')
    expect(reloadedOnB.hasDraft).toBe(false)

    reloadedOnB.activateDraft('blank:tab-a')
    reloadedOnB.trackDraftThread(null, 'workflows/a.json')
    expect(reloadedOnB.draft).toBe('Draft on workflow A')

    const key = StorageKeys.agentComposerDraft(getWorkspaceId())
    localStorage.setItem(
      key,
      JSON.stringify({
        threadId: null,
        text: 'Legacy draft without tab',
        workflowReferences: [],
      }),
    )
    const reloadedLegacy = await reloadPage()
    reloadedLegacy.trackDraftThread(null, 'workflows/b.json')
    expect(reloadedLegacy.hasDraft).toBe(false)
  })
})

describe('composer prompt origin (PM-1474 F11)', () => {
  it('starts out typed and stays typed while the user writes', () => {
    const store = useAgentComposerStore()

    expect(store.promptOrigin).toBe('typed')
    store.setText('make me a workflow')
    expect(store.promptOrigin).toBe('typed')
  })

  it('records a suggestion chip, and keeps it across a later reword', () => {
    const store = useAgentComposerStore()
    store.markSuggestedPrompt()
    expect(store.promptOrigin).toBe('suggestion')

    store.setText('upscale this image, but in anime style')

    expect(store.promptOrigin).toBe('suggestion')
  })

  it('records a prompt reopened through the conversation edit action', () => {
    const store = useAgentComposerStore()
    store.replacePrompt({ text: 'the earlier prompt', workflowReferences: [] })

    expect(store.promptOrigin).toBe('edited')
  })

  it('resets to typed once the message is on its way, so the next one is its own', () => {
    const store = useAgentComposerStore()
    store.markSuggestedPrompt()

    store.startGateHold('cm-1')

    expect(store.promptOrigin).toBe('typed')
  })

  it('restores the prompt origin when a withdrawn gate hold returns the draft', () => {
    const store = useAgentComposerStore()
    store.setText('Upscale this image')
    store.markSuggestedPrompt()
    store.startGateHold('cm-1')
    store.cancelGateHold()
    store.restoreSubmissionMeta('suggestion', null)

    expect(store.promptOrigin).toBe('suggestion')
  })

  it('carries the clicked chip beside the origin, and drops it at the same moment', () => {
    const store = useAgentComposerStore()
    expect(store.starterPrompt).toBeNull()
    store.markSuggestedPrompt({ id: 'slot_3', clickId: 'click-1' })
    expect(store.starterPrompt).toEqual({
      id: 'slot_3',
      clickId: 'click-1',
    })

    // A reword is still that chip's message.
    store.setText('find me an upscaler, but for hands')
    expect(store.starterPrompt).toEqual({
      id: 'slot_3',
      clickId: 'click-1',
    })

    store.startGateHold('cm-1')

    expect(store.promptOrigin).toBe('typed')
    expect(store.starterPrompt).toBeNull()
  })

  it('drops click attribution when an editor update fully removes the prompt', () => {
    const store = useAgentComposerStore()
    store.setText('Find an upscaling workflow')
    store.markSuggestedPrompt({ id: 'slot_3', clickId: 'click-1' })

    store.applyEditorPrompt({ text: '', references: [] })

    expect(store.promptOrigin).toBe('typed')
    expect(store.starterPrompt).toBeNull()
  })

  it('keeps click attribution when an editor update rewords the prompt', () => {
    const store = useAgentComposerStore()
    store.setText('Find an upscaling workflow')
    store.markSuggestedPrompt({ id: 'slot_3', clickId: 'click-1' })

    store.applyEditorPrompt({
      text: 'Find an upscaling workflow for portraits',
      references: [],
    })

    expect(store.promptOrigin).toBe('suggestion')
    expect(store.starterPrompt).toEqual({
      id: 'slot_3',
      clickId: 'click-1',
    })
  })

  it('drops the chip when the prompt is reopened through the edit action instead', () => {
    const store = useAgentComposerStore()
    store.markSuggestedPrompt({ id: 'slot_3', clickId: 'click-1' })

    store.replacePrompt({ text: 'the earlier prompt', workflowReferences: [] })

    expect(store.promptOrigin).toBe('edited')
    expect(store.starterPrompt).toBeNull()
  })

  it('leaves the origin typed after a gate hold clears when the user writes something new', () => {
    const store = useAgentComposerStore()
    store.markSuggestedPrompt()
    store.startGateHold('cm-1')
    store.setText('never mind, do this instead')

    expect(store.promptOrigin).toBe('typed')
  })

  it('drops background workflow reference completions for a discarded chat while still inserting into a live empty chat', () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    const discardedCapture = store.captureReferenceInsertion()

    store.activateDraft('thread:live')
    const liveCapture = store.captureReferenceInsertion()

    store.activateDraft('thread:b')
    store.discardDraft('thread:a')

    store.insertWorkflowReferenceInDraft(discardedCapture, {
      id: 'wf-dead',
      name: 'Dead',
    })
    store.insertWorkflowReferenceInDraft(liveCapture, {
      id: 'wf-live',
      name: 'Live',
    })

    store.activateDraft('thread:a')
    expect(store.hasDraft).toBe(false)
    expect(store.workflowReferences).toEqual([])

    store.activateDraft('thread:live')
    expect(store.workflowReferences).toEqual([
      { id: 'wf-live', name: 'Live', textOffset: 0 },
    ])
  })

  it('does not delete edited text when a captured trigger range no longer matches before background reference insertion', () => {
    const store = useAgentComposerStore()
    store.activateDraft('thread:a')
    store.setText('use @')
    const captured = store.captureReferenceInsertion(4, 5, {
      textOffset: 4,
      referenceIndex: 0,
    })

    store.activateDraft('thread:b')
    store.activateDraft('thread:a')
    store.setText('use safe words')

    store.insertWorkflowReferenceInDraft(captured, {
      id: 'wf-hero',
      name: 'Hero',
    })

    expect(store.draft).toBe('use  safe words')
    expect(store.workflowReferences).toEqual([
      { id: 'wf-hero', name: 'Hero', textOffset: 4 },
    ])
  })
})

describe('composer account switch', () => {
  it("does not carry one account's draft into the next account's storage", async () => {
    onTestFinished(() => setStorageAccountSubject(undefined))
    setStorageAccountSubject('account-a')
    const store = useAgentComposerStore()
    store.trackDraftThread('thread-a')
    store.restorePrompt({ text: 'draft for account A', references: [] })
    await nextTick()
    const keyA = StorageKeys.agentComposerDraft('account-a:personal')
    expect(localStorage.getItem(keyA)).toContain('draft for account A')

    setStorageAccountSubject('account-b')
    await nextTick()

    expect(store.prompt.text).toBe('')
    expect(
      localStorage.getItem(
        StorageKeys.agentComposerDraft('account-b:personal'),
      ),
    ).toBeNull()
    expect(localStorage.getItem(keyA)).toContain('draft for account A')
  })

  it("saves and restores the next account's draft in the chat left open across the switch", async () => {
    onTestFinished(() => setStorageAccountSubject(undefined))
    setStorageAccountSubject('account-a')
    const store = useAgentComposerStore()
    store.trackDraftThread(null, 'workflows/Shared.json')
    store.restorePrompt({ text: 'draft for account A', references: [] })
    await nextTick()

    setStorageAccountSubject('account-b')
    await nextTick()
    store.restorePrompt({ text: 'draft for account B', references: [] })
    await nextTick()

    const keyB = StorageKeys.agentComposerDraft('account-b:personal')
    expect(localStorage.getItem(keyB)).toContain('draft for account B')
    expect(
      localStorage.getItem(
        StorageKeys.agentComposerDraft('account-a:personal'),
      ),
    ).not.toContain('draft for account B')

    store.$dispose()
    delete getActivePinia()?.state.value[store.$id]
    const reloaded = useAgentComposerStore()
    reloaded.trackDraftThread(null, 'workflows/Shared.json')
    expect(reloaded.prompt.text).toBe('draft for account B')
  })

  it("does not restore the previous account's draft when the next account's stored drafts are unreadable", async () => {
    onTestFinished(() => setStorageAccountSubject(undefined))
    setStorageAccountSubject('account-a')
    const store = useAgentComposerStore()
    store.trackDraftThread(null, 'workflows/Shared.json')
    store.restorePrompt({ text: 'draft for account A', references: [] })
    await nextTick()
    const keyB = StorageKeys.agentComposerDraft('account-b:personal')
    localStorage.setItem(keyB, '{')

    setStorageAccountSubject('account-b')
    await nextTick()
    store.trackDraftThread(null, 'workflows/Shared.json')
    await nextTick()

    expect(store.prompt.text).toBe('')
    expect(localStorage.getItem(keyB) ?? '').not.toContain(
      'draft for account A',
    )
  })
})
