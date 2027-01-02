import { zAgentPostMessageRequest } from '@comfyorg/ingest-types/zod'
import { reportError } from '@comfyorg/telemetry/reportError'
import { afterEach, assert, describe, expect, it, vi } from 'vitest'
import { ref, watch } from 'vue'

import { i18n } from '@/i18n'
import {
  AgentApiError,
  AgentResponseUnreadableError,
} from '@/workbench/extensions/agent/services/agent/agentRestClient'
import { useAgentComposerStore } from '@/workbench/extensions/agent/stores/agent/agentComposerStore'
import type { ComposerAttachment } from '@/workbench/extensions/agent/types/composerAttachment'

import {
  CONTENT_READ_TIMEOUT_MS,
  MAX_ATTACHMENT_BYTES,
  MAX_TURN_ATTACHMENTS,
  useAttachment,
} from './useAttachment'

function fileOfSize(name: string, size: number, type = 'image/png'): File {
  const file = new File(['x'], name, { type })
  Object.defineProperty(file, 'size', { value: size })
  return file
}

function identicalFile(name: string, size: number, type = 'image/png'): File {
  const file = new File(['x'], name, { type, lastModified: 0 })
  Object.defineProperty(file, 'size', { value: size })
  return file
}

function chipRegistry() {
  const chips: ComposerAttachment[] = []
  return {
    chips,
    staged: () => chips,
    stage: (attachment: ComposerAttachment) => {
      chips.push(attachment)
      return true
    },
    update: (id: string, patch: Partial<ComposerAttachment>) => {
      const index = chips.findIndex((chip) => chip.id === id)
      if (index >= 0) chips[index] = { ...chips[index], ...patch }
    },
    remove: (id: string) => {
      const index = chips.findIndex((chip) => chip.id === id)
      if (index >= 0) chips.splice(index, 1)
    },
  }
}

describe('useAttachment', () => {
  it('deduplicates a file within a batch and across pending drops', async () => {
    const store = useAgentComposerStore()
    const upload = vi.fn(async (file: File) => ({ ref: file.name }))
    const onDuplicate = vi.fn()
    const { addFiles } = useAttachment({
      upload,
      onDuplicate,
      staged: () => store.attachments,
      stage: store.addAttachment,
      update: store.updateAttachment,
      remove: store.removeAttachment,
    })
    const file = new File(['image'], 'cat.png', { lastModified: 1 })
    const batch = addFiles([file, file, file])
    expect(onDuplicate).toHaveBeenCalledExactlyOnceWith(['cat.png', 'cat.png'])
    const repeated = addFiles([
      new File(['image'], 'cat.png', { lastModified: 1 }),
    ])
    expect(store.attachments).toHaveLength(1)
    await expect(repeated).resolves.toBe(false)
    await expect(batch).resolves.toBe(true)
    expect(upload).toHaveBeenCalledOnce()
    expect(onDuplicate).toHaveBeenLastCalledWith(['cat.png'])
    expect(onDuplicate).toHaveBeenCalledTimes(2)
  })

  it('ignores a settled duplicate but allows a removed file to be added again', async () => {
    const store = useAgentComposerStore()
    const upload = vi.fn(async (file: File) => ({ ref: file.name }))
    const onDuplicate = vi.fn()
    const { addFiles } = useAttachment({
      upload,
      onDuplicate,
      staged: () => store.attachments,
      stage: store.addAttachment,
      update: store.updateAttachment,
      remove: store.removeAttachment,
    })
    const file = new File(['image'], 'cat.png', { lastModified: 1 })
    await addFiles([file])
    expect(onDuplicate).not.toHaveBeenCalled()
    const original = store.attachments[0]
    store.referenceAttachment(original.id)
    store.referenceAttachment(original.id)
    await expect(addFiles([file])).resolves.toBe(false)
    expect(store.attachments).toEqual([original])
    expect(store.prompt.references).toHaveLength(2)
    store.removeAttachment(original.id)
    await expect(addFiles([file])).resolves.toBe(true)
    expect(store.attachments).toHaveLength(1)
    expect(store.attachments[0].id).not.toBe(original.id)
    expect(store.attachments[0].ref).toBe('cat.png')
    expect(upload).toHaveBeenCalledOnce()
    expect(onDuplicate).toHaveBeenCalledExactlyOnceWith(['cat.png'])
  })

  it.for([
    { body: 'different size', lastModified: 1 },
    { body: 'image', lastModified: 2 },
  ])(
    'keeps same-named files with distinct source metadata: %j',
    async (source) => {
      const store = useAgentComposerStore()
      const upload = vi.fn(async (file: File) => ({ ref: file.name }))
      const { addFiles } = useAttachment({
        upload,
        staged: () => store.attachments,
        stage: store.addAttachment,
        update: store.updateAttachment,
        remove: store.removeAttachment,
      })
      await addFiles([
        new File(['image'], 'cat.png', { lastModified: 1 }),
        new File([source.body], 'cat.png', {
          lastModified: source.lastModified,
        }),
      ])
      expect(store.attachments.map(({ name }) => name)).toEqual([
        'cat.png',
        'cat.png',
      ])
      expect(upload).toHaveBeenCalledTimes(2)
    },
  )

  it('keeps different files that share name, size and time, and still rejects a copy (BE-30191)', async () => {
    const store = useAgentComposerStore()
    const upload = vi.fn(async (file: File) => ({ ref: await file.text() }))
    const onDuplicate = vi.fn()
    const { addFiles } = useAttachment({
      upload,
      onDuplicate,
      staged: () => store.attachments,
      stage: store.addAttachment,
      update: store.updateAttachment,
      remove: store.removeAttachment,
    })
    const twin = (body: string) =>
      new File([body], 'frame.png', { type: 'image/png', lastModified: 1 })
    await expect(addFiles([twin('red!'), twin('blue')])).resolves.toBe(true)
    expect(store.attachments.map(({ ref }) => ref)).toEqual(['red!', 'blue'])
    await expect(addFiles([twin('blue')])).resolves.toBe(false)
    await expect(addFiles([twin('gold')])).resolves.toBe(true)
    expect(store.attachments.map(({ ref }) => ref)).toEqual([
      'red!',
      'blue',
      'gold',
    ])
    expect(upload).toHaveBeenCalledTimes(3)
    expect(onDuplicate).toHaveBeenCalledExactlyOnceWith(['frame.png'])
  })

  it('returns a removed file to its place when it is attached again (BE-30191)', async () => {
    const store = useAgentComposerStore()
    const upload = vi.fn(async (file: File) => ({ ref: await file.text() }))
    const { addFiles } = useAttachment({
      upload,
      staged: () => store.attachments,
      stage: store.addAttachment,
      update: store.updateAttachment,
      remove: store.removeAttachment,
    })
    const first = new File(['first'], 'frame.png', { lastModified: 1 })
    const second = new File(['second'], 'frame.png', { lastModified: 1 })
    await addFiles([first, second])
    store.removeAttachment(store.attachments[0].id)
    await addFiles([new File(['first'], 'frame.png', { lastModified: 1 })])
    expect(store.attachments.map(({ ref }) => ref)).toEqual(['first', 'second'])
  })

  describe('same-metadata twins (BE-30191)', () => {
    const twin = (body: string) =>
      new File([body], 'frame.png', { type: 'image/png', lastModified: 1 })
    const refs = (store: ReturnType<typeof useAgentComposerStore>) =>
      store.attachments.map(({ ref }) => ref)

    function setup(extra: Partial<Parameters<typeof useAttachment>[0]> = {}) {
      const store = useAgentComposerStore()
      const upload = vi.fn(async (file: File) => ({ ref: await file.text() }))
      const onDuplicate = vi.fn()
      const attachment = useAttachment({
        upload,
        onDuplicate,
        staged: () => store.attachments,
        stage: store.addAttachment,
        stagedForSource: store.attachmentsOwning,
        stageForSource: store.addAttachmentForSource,
        removedSourceKeys: store.removedSourceKeys,
        removedSourceFiles: store.removedSourceFiles,
        recordFile: store.recordAttachmentFile,
        stagedFile: store.attachmentFile,
        update: store.updateAttachment,
        remove: store.removeAttachment,
        discard: store.discardAttachment,
        ...extra,
      })
      return { store, upload, onDuplicate, ...attachment }
    }

    const discardedNotice = (name: string) =>
      i18n.global.t('agent.attachmentDiscardedOnSwitch', { name })

    it('keeps a kept draft able to tell its twins apart', async () => {
      const { store, addFiles, onDuplicate } = setup()
      store.activateDraft('a')
      await addFiles([twin('red!'), twin('blue')])
      store.activateDraft('b')
      await addFiles([new File(['other'], 'other.png', { lastModified: 2 })])
      store.activateDraft('a')
      store.removeAttachment(store.attachments[1].id)
      await expect(addFiles([twin('blue')])).resolves.toBe(true)
      expect(refs(store)).toEqual(['red!', 'blue'])
      expect(onDuplicate).not.toHaveBeenCalled()
    })

    it('stages overlapping picks in the order they were made', async () => {
      const { store, addFiles, onDuplicate } = setup()
      await Promise.all([
        addFiles([twin('red!'), twin('blue')]),
        addFiles([twin('gold')]),
        addFiles([new File(['plain'], 'plain.png', { lastModified: 2 })]),
      ])
      expect(refs(store)).toEqual(['red!', 'blue', 'gold', 'plain'])
      expect(onDuplicate).not.toHaveBeenCalled()
    })

    it('does not move a pick into the chat opened while it was compared, and says so', async () => {
      let scope = 'a'
      const onError = vi.fn()
      const { store, addFiles, upload } = setup({
        draftScope: () => scope,
        onError,
      })
      store.activateDraft('a')
      const picked = addFiles([twin('red!'), twin('blue')])
      scope = 'b'
      store.activateDraft('b')
      await expect(picked).resolves.toBe(false)
      expect(store.attachments).toEqual([])
      store.activateDraft('a')
      expect(store.attachments).toEqual([])
      expect(upload).not.toHaveBeenCalled()
      expect(onError).toHaveBeenCalledExactlyOnceWith(
        discardedNotice('frame.png, frame.png'),
      )
    })

    it('tells the user when a drop queued behind a comparison is discarded by a chat switch', async () => {
      let scope = 'a'
      const onError = vi.fn()
      const { store, addFiles, addDeferredFile, addUnsupportedAsset } = setup({
        draftScope: () => scope,
        onError,
      })
      store.activateDraft('a')
      const picked = addFiles([twin('red!'), twin('blue')])
      const resolve = vi.fn(
        async () => new File(['green'], 'green.png', { type: 'image/png' }),
      )
      const dropped = addDeferredFile('green.png', resolve, 'uri:green')
      const unsupported = addUnsupportedAsset('scene.usdz', 'asset:scene')
      scope = 'b'
      store.activateDraft('b')
      await Promise.all([picked, dropped, unsupported])
      expect(resolve).not.toHaveBeenCalled()
      store.activateDraft('a')
      expect(store.attachments).toEqual([])
      expect(onError.mock.calls).toEqual([
        [discardedNotice('frame.png, frame.png')],
        [discardedNotice('green.png')],
        [discardedNotice('scene.usdz')],
      ])
    })

    it('does not report a pick canceled while compared as discarded', async () => {
      const onError = vi.fn()
      const { addFiles, cancelAllUploads } = setup({ onError })
      const picked = addFiles([twin('red!'), twin('blue')])
      cancelAllUploads()
      await expect(picked).resolves.toBe(false)
      expect(onError).not.toHaveBeenCalled()
    })

    it('cancels a pick that is still being compared', async () => {
      const { store, addFiles, cancelAllUploads, upload } = setup()
      const picked = addFiles([twin('red!'), twin('blue')])
      cancelAllUploads()
      await expect(picked).resolves.toBe(false)
      expect(store.attachments).toEqual([])
      expect(upload).not.toHaveBeenCalled()
    })

    it('holds the send while a pick is still being compared', async () => {
      const { addFiles, derivingWorkflow } = setup()
      const picked = addFiles([twin('red!'), twin('blue')])
      expect(derivingWorkflow.value).toBe(true)
      await picked
      await vi.waitFor(() => expect(derivingWorkflow.value).toBe(false))
    })

    it('does not report an unreadable twin as already added', async () => {
      const { store, addFiles, onDuplicate } = setup()
      await addFiles([twin('red!')])
      const unreadable = twin('blue')
      vi.spyOn(unreadable, 'arrayBuffer').mockRejectedValue(
        new DOMException('gone', 'NotReadableError'),
      )
      await addFiles([unreadable])
      expect(onDuplicate).not.toHaveBeenCalled()
      expect(store.attachments).toHaveLength(2)
    })

    it('does not read oversized twins before rejecting them', async () => {
      const { addFiles } = setup({ maxBytes: () => 2 })
      const files = [twin('red!'), twin('blue')]
      const reads = files.map((file) => vi.spyOn(file, 'arrayBuffer'))
      await addFiles(files)
      expect(reads.map((read) => read.mock.calls.length)).toEqual([0, 0])
    })

    it('returns a reattached twin to its place after its rival is gone', async () => {
      const { store, addFiles } = setup()
      await addFiles([twin('red!'), twin('blue')])
      await addFiles([new File(['other'], 'other.png', { lastModified: 2 })])
      store.removeAttachment(store.attachments[0].id)
      store.removeAttachment(store.attachments[0].id)
      await addFiles([twin('blue')])
      expect(refs(store)).toEqual(['blue', 'other'])
    })

    it('does not give the place of a removed twin to a different file', async () => {
      const { store, addFiles } = setup()
      await addFiles([twin('red!')])
      await addFiles([new File(['other'], 'other.png', { lastModified: 2 })])
      store.removeAttachment(store.attachments[0].id)
      await addFiles([twin('gold')])
      expect(refs(store)).toEqual(['other', 'gold'])
      await addFiles([twin('red!')])
      expect(refs(store)).toEqual(['red!', 'other', 'gold'])
    })

    const anchor = (body: string) =>
      new File([body], 'anchor.png', { type: 'image/png', lastModified: 2 })

    it('tells twins apart after the panel is reopened', async () => {
      const first = setup()
      await first.addFiles([twin('red!')])
      const reopened = setup()
      await expect(reopened.addFiles([twin('blue')])).resolves.toBe(true)
      expect(refs(reopened.store)).toEqual(['red!', 'blue'])
      expect(reopened.onDuplicate).not.toHaveBeenCalled()
    })

    it('does not give a file the place another chat remembers', async () => {
      const { store, addFiles } = setup()
      store.activateDraft('a')
      await addFiles([twin('red!')])
      await addFiles([anchor('in-a')])
      store.removeAttachment(store.attachments[0].id)
      store.activateDraft('b')
      await addFiles([twin('blue')])
      await addFiles([anchor('in-b')])
      store.removeAttachment(store.attachments[0].id)
      await addFiles([twin('red!')])
      expect(refs(store)).toEqual(['in-b', 'red!'])
      store.activateDraft('a')
      await addFiles([twin('red!')])
      expect(refs(store)).toEqual(['red!', 'in-a'])
    })

    it('does not hold a pick in another chat behind a slow comparison', async () => {
      const scope = ref('a')
      const { store, addFiles, derivingWorkflow } = setup({
        draftScope: () => scope.value,
      })
      store.activateDraft('a')
      await addFiles([twin('red!')])
      const slow = twin('blue')
      let release = () => {}
      vi.spyOn(slow, 'arrayBuffer').mockReturnValue(
        new Promise((resolve) => {
          release = () => resolve(new TextEncoder().encode('blue').buffer)
        }),
      )
      const pickedInA = addFiles([slow])
      await new Promise((resolve) => setTimeout(resolve, 0))
      expect(derivingWorkflow.value).toBe(true)
      scope.value = 'b'
      store.activateDraft('b')
      void addFiles([anchor('in-b')])
      await vi.waitFor(() => expect(refs(store)).toEqual(['in-b']))
      await vi.waitFor(() => expect(derivingWorkflow.value).toBe(false))
      release()
      await expect(pickedInA).resolves.toBe(false)
      expect(refs(store)).toEqual(['in-b'])
    })

    it('returns the same removed twin to its place without a comparison', async () => {
      const { store, addFiles } = setup()
      const red = twin('red!')
      const blue = twin('blue')
      await addFiles([red, blue])
      await addFiles([anchor('other')])
      store.removeAttachment(store.attachments[0].id)
      store.removeAttachment(store.attachments[0].id)
      await addFiles([red])
      expect(refs(store)).toEqual(['red!', 'other'])
      store.removeAttachment(store.attachments[0].id)
      await addFiles([blue])
      expect(refs(store)).toEqual(['blue', 'other'])
    })

    it('does not stage a compared pick cancelled as its comparison ends', async () => {
      const { store, addFiles, cancelAllUploads, derivingWorkflow, upload } =
        setup()
      watch(
        derivingWorkflow,
        (deriving) => {
          if (!deriving) cancelAllUploads()
        },
        { flush: 'sync' },
      )
      await expect(addFiles([twin('red!'), twin('blue')])).resolves.toBe(false)
      expect(store.attachments).toEqual([])
      expect(upload).not.toHaveBeenCalled()
    })

    it('rolls back an unsupported file staged with a pick canceled as its comparison ends', async () => {
      const { store, addFiles, cancelAllUploads, derivingWorkflow, upload } =
        setup()
      watch(
        derivingWorkflow,
        (deriving) => {
          if (!deriving) cancelAllUploads()
        },
        { flush: 'sync' },
      )
      const scene = new File(['x'], 'doc.pdf', { type: 'application/pdf' })
      await expect(addFiles([twin('red!'), scene, twin('blue')])).resolves.toBe(
        false,
      )
      expect(store.attachments).toEqual([])
      expect(upload).not.toHaveBeenCalled()
    })

    it('keeps no removed file for a pick rolled back after its comparison', async () => {
      const { store, addFiles, cancelAllUploads, derivingWorkflow } = setup()
      await addFiles([anchor('kept')])
      await vi.waitFor(() => expect(derivingWorkflow.value).toBe(false))
      const stop = watch(
        derivingWorkflow,
        (deriving) => {
          if (!deriving) cancelAllUploads()
        },
        { flush: 'sync' },
      )
      await addFiles([twin('red!'), twin('blue')])
      stop()
      expect(refs(store)).toEqual(['kept'])
      expect(store.removedSourceKeys()).toEqual([])
      expect(store.removedSourceFiles()).toEqual([])
    })

    it('keeps no removed file for an upload that failed or was canceled', async () => {
      const { store, addFiles, cancelUpload, upload } = setup({
        onError: vi.fn(),
      })
      let abortBlue = () => {}
      upload.mockImplementation(async (file: File) => {
        const body = await file.text()
        if (body === 'red!') throw new Error('boom')
        if (body === 'blue')
          await new Promise((_resolve, reject) => {
            abortBlue = () => reject(new DOMException('Aborted', 'AbortError'))
          })
        return { ref: body }
      })
      const picked = addFiles([twin('red!'), twin('blue'), anchor('after')])
      await vi.waitFor(() => expect(refs(store)).toEqual(['', 'after']))
      cancelUpload(store.attachments[0].id)
      abortBlue()
      await picked
      expect(refs(store)).toEqual(['after'])
      expect(store.removedSourceKeys()).toEqual([])
    })

    it('still remembers where a chip the user removed sat', async () => {
      const { store, addFiles } = setup()
      await addFiles([twin('red!'), anchor('after')])
      store.removeAttachment(store.attachments[0].id)
      expect(store.removedSourceFiles()).toHaveLength(1)
    })

    it('stages a pick whose twin read never settles once the read times out', async () => {
      vi.useFakeTimers()
      try {
        const { store, addFiles, derivingWorkflow } = setup()
        await addFiles([twin('red!')])
        const stuck = twin('blue')
        vi.spyOn(stuck, 'arrayBuffer').mockReturnValue(new Promise(() => {}))
        const picked = addFiles([stuck])
        expect(derivingWorkflow.value).toBe(true)
        await vi.advanceTimersByTimeAsync(CONTENT_READ_TIMEOUT_MS - 1)
        expect(derivingWorkflow.value).toBe(true)
        await vi.advanceTimersByTimeAsync(1)
        await expect(picked).resolves.toBe(true)
        expect(derivingWorkflow.value).toBe(false)
        expect(refs(store)).toEqual(['red!', 'blue'])
      } finally {
        vi.useRealTimers()
      }
    })

    it('does not hold a pick behind a staged twin whose read never settles', async () => {
      vi.useFakeTimers()
      try {
        const { store, addFiles, derivingWorkflow } = setup()
        const stuck = twin('red!')
        vi.spyOn(stuck, 'arrayBuffer').mockReturnValue(new Promise(() => {}))
        const first = addFiles([stuck])
        await vi.advanceTimersByTimeAsync(CONTENT_READ_TIMEOUT_MS)
        await expect(first).resolves.toBe(true)
        const picked = addFiles([twin('blue')])
        await vi.advanceTimersByTimeAsync(0)
        await expect(picked).resolves.toBe(true)
        expect(refs(store)).toEqual(['red!', 'blue'])
        await vi.waitFor(() => expect(derivingWorkflow.value).toBe(false))
      } finally {
        vi.useRealTimers()
      }
    })

    it('rejects a staged twin picked again without a comparison', async () => {
      const { store, addFiles, onDuplicate } = setup({
        removedSourceFiles: undefined,
      })
      const red = twin('red!')
      const blue = twin('blue')
      await addFiles([red, blue])
      store.removeAttachment(store.attachments[0].id)
      await addFiles([blue])
      expect(refs(store)).toEqual(['blue'])
      expect(onDuplicate).toHaveBeenCalledWith(['frame.png'])
    })

    it('rejects a reattached twin picked again after its rival left again', async () => {
      const { store, addFiles, onDuplicate } = setup()
      const red = twin('red!')
      const blue = twin('blue')
      await addFiles([red, blue])
      store.removeAttachment(store.attachments[0].id)
      store.removeAttachment(store.attachments[0].id)
      await addFiles([blue])
      await addFiles([red])
      expect(refs(store)).toEqual(['red!', 'blue'])
      store.removeAttachment(store.attachments[0].id)
      await addFiles([blue])
      expect(refs(store)).toEqual(['blue'])
      expect(onDuplicate).toHaveBeenCalledWith(['frame.png'])
    })

    it('keeps drops made during a comparison after the picked twins', async () => {
      const { store, addFiles, addDeferredFile, addUnsupportedAsset } = setup()
      const picked = addFiles([twin('red!'), twin('blue')])
      const dropped = addDeferredFile(
        'green.png',
        async () => new File(['green'], 'green.png', { type: 'image/png' }),
        'uri:green',
      )
      const unsupported = addUnsupportedAsset('scene.usdz', 'asset:scene')
      await Promise.all([picked, dropped, unsupported])
      expect(store.attachments.map(({ ref, name }) => ref || name)).toEqual([
        'red!',
        'blue',
        'green',
        'scene.usdz',
      ])
    })

    it('runs an asset admission at once when nothing is being compared', () => {
      const { inAdmissionOrder } = setup()
      expect(inAdmissionOrder(() => 'staged')).toBe('staged')
    })

    it('releases later picks and the send when a stuck comparison is cancelled', async () => {
      const { store, addFiles, cancelAllUploads, derivingWorkflow } = setup()
      const stuck = twin('blue')
      let readStarted = () => {}
      const reading = new Promise<void>((resolve) => {
        readStarted = resolve
      })
      vi.spyOn(stuck, 'arrayBuffer').mockImplementation(() => {
        readStarted()
        return new Promise(() => {})
      })
      const picked = addFiles([twin('red!'), stuck])
      expect(derivingWorkflow.value).toBe(true)
      await reading
      await new Promise((resolve) => setTimeout(resolve, 0))
      cancelAllUploads()
      await expect(picked).resolves.toBe(false)
      expect(derivingWorkflow.value).toBe(false)
      await expect(addFiles([anchor('after')])).resolves.toBe(true)
      expect(refs(store)).toEqual(['after'])
    })

    it('does not hold the send for a pick compared against a full tray', async () => {
      const { store, addFiles, derivingWorkflow, onDuplicate } = setup()
      await addFiles([
        twin('red!'),
        ...Array.from(
          { length: MAX_TURN_ATTACHMENTS - 1 },
          (_unused, index) =>
            new File([`filler-${index}`], `filler-${index}.png`, {
              type: 'image/png',
              lastModified: 2,
            }),
        ),
      ])
      expect(store.attachments).toHaveLength(MAX_TURN_ATTACHMENTS)
      await vi.waitFor(() => expect(derivingWorkflow.value).toBe(false))
      const again = twin('red!')
      let finishRead = (_bytes: ArrayBuffer) => {}
      const read = new Promise<ArrayBuffer>((resolve) => {
        finishRead = resolve
      })
      vi.spyOn(again, 'arrayBuffer').mockReturnValue(read)
      const picked = addFiles([again])
      expect(derivingWorkflow.value).toBe(false)
      finishRead(await twin('red!').arrayBuffer())
      await expect(picked).resolves.toBe(false)
      expect(onDuplicate).toHaveBeenCalledExactlyOnceWith(['frame.png'])
      expect(store.attachments).toHaveLength(MAX_TURN_ATTACHMENTS)
    })

    it('reports a full-tray duplicate as a duplicate after a send clears the tray', async () => {
      const onError = vi.fn()
      const { store, addFiles, derivingWorkflow, onDuplicate } = setup({
        onError,
      })
      await addFiles([
        twin('red!'),
        ...Array.from(
          { length: MAX_TURN_ATTACHMENTS - 1 },
          (_unused, index) =>
            new File([`filler-${index}`], `filler-${index}.png`, {
              type: 'image/png',
              lastModified: 2,
            }),
        ),
      ])
      await vi.waitFor(() => expect(derivingWorkflow.value).toBe(false))
      const again = twin('red!')
      let finishRead = (_bytes: ArrayBuffer) => {}
      vi.spyOn(again, 'arrayBuffer').mockReturnValue(
        new Promise<ArrayBuffer>((resolve) => {
          finishRead = resolve
        }),
      )
      const picked = addFiles([again])
      expect(derivingWorkflow.value).toBe(false)
      store.clearDraft()
      finishRead(await twin('red!').arrayBuffer())
      await expect(picked).resolves.toBe(false)
      expect(onDuplicate).toHaveBeenCalledExactlyOnceWith(['frame.png'])
      expect(onError).not.toHaveBeenCalled()
      expect(store.attachments).toEqual([])
    })

    it('does not read unsupported twins', async () => {
      const { addFiles } = setup()
      const files = ['a', 'b'].map(
        (body) => new File([body], 'notes.xyz', { lastModified: 1 }),
      )
      const reads = files.map((file) => vi.spyOn(file, 'arrayBuffer'))
      await addFiles(files)
      expect(reads.map((read) => read.mock.calls.length)).toEqual([0, 0])
    })

    it('keeps removed places when a held send is withdrawn', async () => {
      const { store, addFiles } = setup()
      await addFiles([twin('red!')])
      await addFiles([anchor('other')])
      store.removeAttachment(store.attachments[0].id)
      store.retainAssets(
        'held',
        store.attachments.map(({ id }) => id),
      )
      store.startGateHold('held')
      const held = store.cancelGateHold()
      assert.exists(held)
      store.restorePrompt(
        held.snapshot.prompt,
        held.snapshot.attachments,
        held.snapshot.removedSlots,
      )
      await addFiles([twin('red!')])
      expect(refs(store)).toEqual(['red!', 'other'])
    })

    it('keeps removed places when a held send returns to its kept chat', async () => {
      const { store, addFiles } = setup()
      store.activateDraft('a')
      await addFiles([twin('red!')])
      await addFiles([anchor('other')])
      store.removeAttachment(store.attachments[0].id)
      store.retainAssets(
        'held',
        store.attachments.map(({ id }) => id),
      )
      store.startGateHold('held')
      store.activateDraft('b')
      const held = store.cancelGateHold()
      assert.exists(held)
      store.restoreKeptDraftSnapshot('a', held.snapshot)
      store.activateDraft('a')
      await addFiles([twin('red!')])
      expect(refs(store)).toEqual(['red!', 'other'])
    })
  })

  it('allows a failed file upload to be retried', async () => {
    const store = useAgentComposerStore()
    const upload = vi.fn(async (file: File) => ({ ref: file.name }))
    upload.mockRejectedValueOnce(new Error('Upload failed'))
    const onDuplicate = vi.fn()
    const { addFiles } = useAttachment({
      upload,
      onDuplicate,
      staged: () => store.attachments,
      stage: store.addAttachment,
      update: store.updateAttachment,
      remove: store.removeAttachment,
    })
    const file = new File(['image'], 'cat.png', { lastModified: 1 })
    await expect(addFiles([file])).resolves.toBe(false)
    await expect(addFiles([file])).resolves.toBe(true)
    expect(store.attachments).toHaveLength(1)
    expect(upload).toHaveBeenCalledTimes(2)
    expect(onDuplicate).not.toHaveBeenCalled()
  })

  it('keeps a fresh re-addition after a cancelled upload settles late', async () => {
    const store = useAgentComposerStore()
    let resolveOldUpload: (result: { ref: string }) => void = () => {}
    const oldUpload = new Promise<{ ref: string }>((resolve) => {
      resolveOldUpload = resolve
    })
    const upload = vi.fn(async (file: File) => ({ ref: file.name }))
    upload.mockReturnValueOnce(oldUpload)
    const { addFiles, cancelUpload } = useAttachment({
      upload,
      staged: () => store.attachments,
      stage: store.addAttachment,
      update: store.updateAttachment,
      remove: store.removeAttachment,
    })
    const file = new File(['image'], 'cat.png', { lastModified: 1 })
    const pending = addFiles([file])
    const oldId = store.attachments[0].id
    cancelUpload(oldId)
    await expect(addFiles([file])).resolves.toBe(true)
    const replacement = store.attachments[0]
    expect(replacement.id).not.toBe(oldId)
    resolveOldUpload({ ref: 'obsolete.png' })
    await pending
    expect(store.attachments).toEqual([replacement])
    expect(replacement.ref).toBe('cat.png')
  })

  it('keeps same-named deferred files from distinct source URIs', async () => {
    const store = useAgentComposerStore()
    const upload = vi.fn(async (file: File) => ({ ref: file.name }))
    const resolve = async () => new File(['image'], 'cat.png')
    const { addDeferredFile } = useAttachment({
      upload,
      staged: () => store.attachments,
      stage: store.addAttachment,
      update: store.updateAttachment,
      remove: store.removeAttachment,
    })
    await Promise.all([
      addDeferredFile('cat.png', resolve, 'uri:/first'),
      addDeferredFile('cat.png', resolve, 'uri:/second'),
    ])
    expect(store.attachments).toHaveLength(2)
    expect(upload).toHaveBeenCalledTimes(2)
  })

  it('deduplicates a deferred source while loading and after upload', async () => {
    const store = useAgentComposerStore()
    const upload = vi.fn(async (file: File) => ({ ref: file.name }))
    const resolve = vi.fn(async () => new File(['image'], 'cat.png'))
    const { addDeferredFile } = useAttachment({
      upload,
      staged: () => store.attachments,
      stage: store.addAttachment,
      update: store.updateAttachment,
      remove: store.removeAttachment,
    })
    const pending = addDeferredFile('cat.png', resolve, 'uri:/source')
    const repeated = addDeferredFile('cat.png', resolve, 'uri:/source')
    expect(store.attachments).toHaveLength(1)
    await expect(repeated).resolves.toBe('duplicate')
    await expect(pending).resolves.toBe('uploaded')
    await expect(
      addDeferredFile('cat.png', resolve, 'uri:/source'),
    ).resolves.toBe('duplicate')
    expect(resolve).toHaveBeenCalledOnce()
    expect(upload).toHaveBeenCalledOnce()
  })

  it('keeps image preview URLs separate from picked video sources', async () => {
    const upload = vi.fn(async (file: File) => ({ ref: file.name }))
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, ...registry })

    await addFiles([
      new File(['x'], 'shot.png', { type: 'image/png' }),
      new File(['x'], 'clip.mp4', { type: 'video/mp4' }),
    ])

    const previews = Object.fromEntries(
      registry.chips.map((chip) => [chip.name, chip.previewUrl !== undefined]),
    )
    expect(previews).toEqual({ 'shot.png': true, 'clip.mp4': false })
    expect(upload).toHaveBeenCalledTimes(2)
  })

  it('stages an unaccepted file type as an invalid chip without uploading or warning', async () => {
    const upload = vi.fn()
    const onError = vi.fn()
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, onError, ...registry })

    const attached = await addFiles([
      new File(['x'], 'doc.pdf', { type: 'application/pdf' }),
      new File(['x'], 'clip.wmv', { type: 'video/x-ms-wmv' }),
    ])

    expect(attached).toBe(false)
    expect(upload).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
    expect(registry.chips).toEqual([
      expect.objectContaining({
        name: 'doc.pdf',
        ref: '',
        validationError: 'unsupported-type',
      }),
      expect.objectContaining({
        name: 'clip.wmv',
        ref: '',
        validationError: 'unsupported-type',
      }),
    ])
    expect(registry.chips.some((chip) => chip.uploading)).toBe(false)
  })

  it('uploads the accepted files out of a mixed batch and keeps the rest as invalid chips', async () => {
    const upload = vi.fn(async (file: File) => ({ ref: file.name }))
    const onError = vi.fn()
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, onError, ...registry })

    const attached = await addFiles([
      new File(['x'], 'notes.md', { type: '' }),
      new File(['x'], 'doc.pdf', { type: 'application/pdf' }),
      new File(['x'], 'mesh.glb', { type: '' }),
    ])

    expect(attached).toBe(true)
    expect(
      registry.chips.map(({ name, validationError }) => [
        name,
        validationError,
      ]),
    ).toEqual([
      ['notes.md', undefined],
      ['doc.pdf', 'unsupported-type'],
      ['mesh.glb', undefined],
    ])
    expect(upload.mock.calls.map(([file]) => file.name)).toEqual([
      'notes.md',
      'mesh.glb',
    ])
    expect(onError).not.toHaveBeenCalled()
  })

  it('stages an oversized unaccepted file as an invalid chip rather than a size warning', async () => {
    const upload = vi.fn()
    const onError = vi.fn()
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, onError, ...registry })

    await addFiles([fileOfSize('huge.pdf', MAX_ATTACHMENT_BYTES + 1)])

    expect(registry.chips).toMatchObject([
      { name: 'huge.pdf', validationError: 'unsupported-type' },
    ])
    expect(onError).not.toHaveBeenCalled()
    expect(upload).not.toHaveBeenCalled()
  })

  it('does not spend a turn slot on a duplicate', async () => {
    const store = useAgentComposerStore()
    const upload = vi.fn(async (file: File) => ({ ref: file.name }))
    const onError = vi.fn()
    const onDuplicate = vi.fn()
    const { addFiles } = useAttachment({
      upload,
      onError,
      onDuplicate,
      staged: () => store.attachments,
      stage: store.addAttachment,
      update: store.updateAttachment,
      remove: store.removeAttachment,
    })
    await addFiles(
      Array.from(
        { length: MAX_TURN_ATTACHMENTS - 1 },
        (_unused, index) =>
          new File(['x'], `${index}.png`, { lastModified: 1 }),
      ),
    )

    await addFiles([
      new File(['x'], '0.png', { lastModified: 1 }),
      new File(['x'], 'last.png', { lastModified: 1 }),
    ])

    expect(store.attachments).toHaveLength(MAX_TURN_ATTACHMENTS)
    expect(store.attachments.at(-1)?.name).toBe('last.png')
    expect(onDuplicate).toHaveBeenCalledExactlyOnceWith(['0.png'])
    expect(onError).not.toHaveBeenCalled()
  })

  it('counts invalid chips toward the cap and stages nothing past it', async () => {
    const upload = vi.fn(async (file: File) => ({ ref: file.name }))
    const onError = vi.fn()
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, onError, ...registry })

    await addFiles(
      Array.from({ length: MAX_TURN_ATTACHMENTS - 1 }, (_unused, index) =>
        fileOfSize(`${index}.pdf`, 1),
      ),
    )
    await addFiles([fileOfSize('last.png', 1), fileOfSize('over.pdf', 1)])

    expect(registry.chips).toHaveLength(MAX_TURN_ATTACHMENTS)
    expect(registry.chips.at(-1)?.name).toBe('last.png')
    expect(registry.chips.some(({ name }) => name === 'over.pdf')).toBe(false)
    expect(upload).toHaveBeenCalledOnce()
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      `Only ${MAX_TURN_ATTACHMENTS} files can be attached to one message`,
    )
  })

  it.for([
    { label: 'an accepted file', name: 'cap-01.png' },
    { label: 'an unaccepted file', name: 'cap-01.pdf' },
  ])(
    'reports $label already in a full tray as a duplicate, not as over the cap',
    async ({ name }) => {
      const store = useAgentComposerStore()
      const upload = vi.fn(async (file: File) => ({ ref: file.name }))
      const onError = vi.fn()
      const onDuplicate = vi.fn()
      const { addFiles } = useAttachment({
        upload,
        onError,
        onDuplicate,
        staged: () => store.attachments,
        stage: store.addAttachment,
        update: store.updateAttachment,
        remove: store.removeAttachment,
      })
      const repeated = () => new File(['x'], name, { lastModified: 1 })
      await addFiles([
        repeated(),
        ...Array.from(
          { length: MAX_TURN_ATTACHMENTS - 1 },
          (_unused, index) =>
            new File(['x'], `filler-${index}.png`, { lastModified: 1 }),
        ),
      ])
      expect(store.attachments).toHaveLength(MAX_TURN_ATTACHMENTS)

      await addFiles([repeated()])

      expect(onDuplicate).toHaveBeenCalledExactlyOnceWith([name])
      expect(onError).not.toHaveBeenCalled()
      expect(store.attachments).toHaveLength(MAX_TURN_ATTACHMENTS)
    },
  )

  it('reports a deferred source already in a full tray as a duplicate', async () => {
    const store = useAgentComposerStore()
    const upload = vi.fn(async (file: File) => ({ ref: file.name }))
    const onError = vi.fn()
    const onDuplicate = vi.fn()
    const { addFiles, addDeferredFile } = useAttachment({
      upload,
      onError,
      onDuplicate,
      staged: () => store.attachments,
      stage: store.addAttachment,
      update: store.updateAttachment,
      remove: store.removeAttachment,
    })
    await addDeferredFile(
      'card.png',
      async () => fileOfSize('card.png', 1),
      'asset:card.png',
    )
    await addFiles(
      Array.from(
        { length: MAX_TURN_ATTACHMENTS - 1 },
        (_unused, index) =>
          new File(['x'], `filler-${index}.png`, { lastModified: 1 }),
      ),
    )
    const resolve = vi.fn(async () => fileOfSize('card.png', 1))

    await expect(
      addDeferredFile('card.png', resolve, 'asset:card.png'),
    ).resolves.toBe('duplicate')
    expect(resolve).not.toHaveBeenCalled()
    expect(onDuplicate).toHaveBeenCalledExactlyOnceWith(['card.png'])
    expect(onError).not.toHaveBeenCalled()
  })

  it('stages a rejected asset as an invalid chip without fetching it, within the cap', async () => {
    const store = useAgentComposerStore()
    const upload = vi.fn(async (file: File) => ({ ref: file.name }))
    const onError = vi.fn()
    const onDuplicate = vi.fn()
    const { addFiles, addUnsupportedAsset } = useAttachment({
      upload,
      onError,
      onDuplicate,
      staged: () => store.attachments,
      stage: store.addAttachment,
      update: store.updateAttachment,
      remove: store.removeAttachment,
    })

    expect(addUnsupportedAsset('scene.usdz', 'asset:scene.usdz')).toBe(
      'unsupported',
    )
    expect(store.attachments).toEqual([
      expect.objectContaining({
        name: 'scene.usdz',
        ref: '',
        sourceKey: 'asset:scene.usdz',
        validationError: 'unsupported-type',
      }),
    ])
    expect(addUnsupportedAsset('scene.usdz', 'asset:scene.usdz')).toBe(
      'duplicate',
    )
    expect(onDuplicate).toHaveBeenCalledExactlyOnceWith(['scene.usdz'])

    await addFiles(
      Array.from(
        { length: MAX_TURN_ATTACHMENTS - 1 },
        (_unused, index) =>
          new File(['x'], `filler-${index}.png`, { lastModified: 1 }),
      ),
    )
    expect(addUnsupportedAsset('doc.pdf', 'asset:doc.pdf')).toBe('too_many')
    expect(store.attachments).toHaveLength(MAX_TURN_ATTACHMENTS)
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      `Only ${MAX_TURN_ATTACHMENTS} files can be attached to one message`,
    )
    expect(upload).toHaveBeenCalledTimes(MAX_TURN_ATTACHMENTS - 1)
  })

  it('refuses a deferred asset once the turn is full', async () => {
    const upload = vi.fn(async (file: File) => ({ ref: file.name }))
    const onError = vi.fn()
    const registry = chipRegistry()
    const { addFiles, addDeferredFile } = useAttachment({
      upload,
      onError,
      ...registry,
    })

    await addFiles(
      Array.from({ length: MAX_TURN_ATTACHMENTS }, (_unused, index) =>
        fileOfSize(`${index}.png`, 1),
      ),
    )

    await expect(
      addDeferredFile('card.png', async () => fileOfSize('card.png', 1)),
    ).resolves.toBe('too_many')
    expect(registry.chips).toHaveLength(MAX_TURN_ATTACHMENTS)
  })

  it('matches the maxItems the generated contract declares', () => {
    const attachments = (count: number) =>
      zAgentPostMessageRequest.safeParse({
        content: 'hi',
        attachments: Array.from({ length: count }, () => 'a.png'),
      }).success

    expect(attachments(MAX_TURN_ATTACHMENTS)).toBe(true)
    expect(attachments(MAX_TURN_ATTACHMENTS + 1)).toBe(false)
  })
  it.for([
    { name: 'clip.mp4', type: 'video/mp4', mediaKind: 'video' },
    { name: 'recording.webm', type: 'audio/webm', mediaKind: 'audio' },
  ])(
    'previews picked $mediaKind while uploading and then uses its server file',
    async ({ name, type, mediaKind }) => {
      let resolveUpload: (result: {
        ref: string
        url: string
      }) => void = () => {}
      const registry = chipRegistry()
      const { addFiles } = useAttachment({
        ...registry,
        upload: () =>
          new Promise((resolve) => {
            resolveUpload = resolve
          }),
      })
      const pending = addFiles([new File(['media'], name, { type })])
      expect(registry.chips[0]).toMatchObject({
        mediaKind,
        mediaUrl: expect.stringMatching(/^blob:/),
        uploading: true,
      })
      expect(registry.chips[0].previewUrl).toBeUndefined()
      resolveUpload({
        ref: 'stored-media',
        url: '/api/view?filename=stored-media&type=input',
      })
      await pending
      expect(registry.chips[0]).toMatchObject({
        mediaKind,
        mediaUrl: '/api/view?filename=stored-media&type=input',
        uploading: false,
      })
      expect(registry.chips[0].previewUrl).toBeUndefined()
    },
  )

  it('rejects files over 20MB before staging or uploading', async () => {
    const upload = vi.fn()
    const onError = vi.fn()
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, onError, ...registry })

    await addFiles([fileOfSize('huge.png', MAX_ATTACHMENT_BYTES + 1)])

    expect(registry.chips).toEqual([])
    expect(upload).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledOnce()
    expect(onError).toHaveBeenCalledWith('huge.png is larger than 20 MB')
  })

  it('rejects an empty file before staging or uploading', async () => {
    const upload = vi.fn()
    const onError = vi.fn()
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, onError, ...registry })

    await addFiles([fileOfSize('blank.png', 0)])

    expect(registry.chips).toEqual([])
    expect(upload).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      'blank.png is empty and could not be attached',
    )
  })

  it('uses the resolved limit for each file', async () => {
    const upload = vi.fn(async (file: File) => ({ ref: file.name }))
    const maxBytes = vi.fn((file: File) =>
      file.type.startsWith('video/') ? 30 * 1024 * 1024 : MAX_ATTACHMENT_BYTES,
    )
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, maxBytes, ...registry })
    const movie = fileOfSize('movie.mp4', 25 * 1024 * 1024, 'video/mp4')

    await addFiles([movie])

    expect(maxBytes).toHaveBeenCalledWith(movie)
    expect(upload).toHaveBeenCalledWith(movie, expect.any(AbortSignal))
  })

  it.for([true, false])(
    'does not upload or warn after cancellation during validation: %s',
    async (valid) => {
      let resolveValidation: (valid: boolean) => void = () => {}
      const validate = vi.fn(
        () =>
          new Promise<boolean>((resolve) => {
            resolveValidation = resolve
          }),
      )
      const upload = vi.fn(async (file: File) => ({ ref: file.name }))
      const onError = vi.fn()
      const registry = chipRegistry()
      const { addFiles, cancelAllUploads } = useAttachment({
        upload,
        validate,
        onError,
        ...registry,
      })

      const pending = addFiles([fileOfSize('clip.mp4', 1024, 'video/mp4')])
      cancelAllUploads()
      resolveValidation(valid)
      await pending

      expect(upload).not.toHaveBeenCalled()
      expect(onError).not.toHaveBeenCalled()
    },
  )

  it('settles a cancelled mixed batch without touching a fresh retry', async () => {
    let resolveValidation: (valid: boolean) => void = () => {}
    const validation = new Promise<boolean>((resolve) => {
      resolveValidation = resolve
    })
    const validate = vi.fn((file: File) =>
      file.name.endsWith('.mp4') ? validation : true,
    )
    const upload = vi.fn(async (file: File) => ({ ref: file.name }))
    const registry = chipRegistry()
    const remove = vi.fn(registry.remove)
    const { addFiles, cancelAllUploads } = useAttachment({
      ...registry,
      remove,
      upload,
      validate,
    })
    const files = [
      fileOfSize('cat.jpg', 1024, 'image/jpeg'),
      fileOfSize('clip.mp4', 1024),
    ]
    const pending = addFiles(files)
    cancelAllUploads()
    validate.mockReturnValue(true)
    await expect(addFiles(files)).resolves.toBe(true)
    const replacements = [...registry.chips]
    resolveValidation(true)
    await expect(pending).resolves.toBe(false)
    const removals = remove.mock.calls.length
    cancelAllUploads()

    expect(remove).toHaveBeenCalledTimes(removals)
    expect(registry.chips).toEqual(replacements)
    expect(registry.chips.map(({ name, ref }) => ({ name, ref }))).toEqual([
      { name: 'cat.jpg', ref: 'cat.jpg' },
      { name: 'clip.mp4', ref: 'clip.mp4' },
    ])
    expect(upload).toHaveBeenCalledTimes(2)
  })

  it('marks an invalid file and uploads the rest of the batch', async () => {
    const upload = vi.fn(async (file: File) => ({ ref: file.name }))
    const registry = chipRegistry()
    const invalid = fileOfSize('renamed.mp4', 1024, 'video/mp4')
    const onError = vi.fn()
    const { addFiles } = useAttachment({
      upload,
      validate: async (file) => file !== invalid,
      onError,
      ...registry,
    })

    await expect(
      addFiles([invalid, fileOfSize('cat.png', 1024)]),
    ).resolves.toBe(true)

    expect(registry.chips).toMatchObject([
      {
        name: 'renamed.mp4',
        ref: '',
        uploading: false,
        validationError: 'invalid-video',
      },
      { name: 'cat.png', ref: 'cat.png', uploading: false },
    ])
    expect(onError).not.toHaveBeenCalled()
    expect(upload).toHaveBeenCalledOnce()
  })

  it.for([true, false])(
    'cancels deferred validation without late uploads or warnings: %s',
    async (valid) => {
      let resolveValidation: (valid: boolean) => void = () => {}
      let started: () => void = () => {}
      const validationStarted = new Promise<void>((resolve) => {
        started = resolve
      })
      const validation = new Promise<boolean>((resolve) => {
        resolveValidation = resolve
      })
      const validate = vi.fn(() => {
        started()
        return validation
      })
      const upload = vi.fn(async (file: File) => ({ ref: file.name }))
      const onError = vi.fn()
      const registry = chipRegistry()
      const { addDeferredFile, cancelAllUploads } = useAttachment({
        upload,
        validate,
        onError,
        ...registry,
      })
      const file = fileOfSize('clip.mp4', 1024, 'video/mp4')
      const pending = addDeferredFile(file.name, async () => file)
      await validationStarted
      cancelAllUploads()
      resolveValidation(valid)

      await expect(pending).resolves.toBe('cancelled')
      expect(onError).not.toHaveBeenCalled()
      expect(upload).not.toHaveBeenCalled()
      expect(registry.chips).toEqual([])
      cancelAllUploads()
      validate.mockResolvedValue(true)
      await expect(addDeferredFile(file.name, async () => file)).resolves.toBe(
        'uploaded',
      )
      expect(registry.chips).toMatchObject([
        { name: file.name, ref: file.name, uploading: false },
      ])
    },
  )

  it('stages a whole batch before uploading it concurrently', async () => {
    const resolvers: Array<(result: { ref: string }) => void> = []
    const upload = vi.fn(
      () =>
        new Promise<{ ref: string }>((resolve) => {
          resolvers.push(resolve)
        }),
    )
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, ...registry })

    const pending = addFiles([
      fileOfSize('a.png', 1),
      fileOfSize('b.png', 1),
      fileOfSize('c.png', 1),
    ])

    expect(registry.chips.map(({ name }) => name)).toEqual([
      'a.png',
      'b.png',
      'c.png',
    ])
    expect(upload).toHaveBeenCalledTimes(3)

    resolvers[2]({ ref: 'c.png' })
    resolvers[0]({ ref: 'a.png' })
    resolvers[1]({ ref: 'b.png' })
    await pending
    expect(registry.chips.map(({ ref }) => ref)).toEqual([
      'a.png',
      'b.png',
      'c.png',
    ])
  })

  it('aborts and removes an upload that exceeds the configured timeout', async () => {
    vi.useFakeTimers()
    try {
      let signal: AbortSignal | undefined
      const upload = vi.fn((_file: File, uploadSignal?: AbortSignal) => {
        signal = uploadSignal
        return new Promise<{ ref: string }>(() => {})
      })
      const onError = vi.fn()
      const registry = chipRegistry()
      const { addFiles } = useAttachment({
        upload,
        uploadTimeoutMs: 1000,
        onError,
        ...registry,
      })

      const pending = addFiles([fileOfSize('stuck.png', 1)])
      await vi.advanceTimersByTimeAsync(1000)
      await pending

      expect(signal?.aborted).toBe(true)
      expect(registry.chips).toEqual([])
      expect(onError).toHaveBeenCalledWith('stuck.png could not be uploaded')
    } finally {
      vi.useRealTimers()
    }
  })

  it('rejects against the resolved limit and warns with that limit', async () => {
    const upload = vi.fn()
    const onError = vi.fn()
    const registry = chipRegistry()
    const { addFiles } = useAttachment({
      upload,
      maxBytes: () => 30 * 1024 * 1024,
      onError,
      ...registry,
    })

    await addFiles([fileOfSize('huge.mp4', 30 * 1024 * 1024 + 1, 'video/mp4')])

    expect(registry.chips).toEqual([])
    expect(upload).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledWith('huge.mp4 is larger than 30 MB')
  })

  it('stages an uploading chip immediately, then settles it with the server ref', async () => {
    let resolveUpload: (result: {
      ref: string
      url?: string
    }) => void = () => {}
    const upload = vi.fn(
      () =>
        new Promise<{ ref: string; url?: string }>((resolve) => {
          resolveUpload = resolve
        }),
    )
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, ...registry })

    const batch = addFiles([fileOfSize('cat.png', 1024)])

    expect(registry.chips).toHaveLength(1)
    expect(registry.chips[0]).toMatchObject({
      name: 'cat.png',
      ref: '',
      uploading: true,
    })
    expect(registry.chips[0].previewUrl).toBeTruthy()

    resolveUpload({
      ref: 'uploaded_cat.png',
      url: '/api/view?filename=uploaded_cat.png&type=input',
    })
    await batch
    expect(registry.chips[0]).toMatchObject({
      ref: 'uploaded_cat.png',
      previewUrl: '/api/view?filename=uploaded_cat.png&type=input',
      uploading: false,
    })
  })

  it('never previews an EXR from its own bytes before upload', async () => {
    const registry = chipRegistry()
    const { addFiles } = useAttachment({
      upload: async () => ({ ref: 'plate.exr' }),
      ...registry,
    })

    const batch = addFiles([fileOfSize('plate.exr', 1024, '')])
    expect(registry.chips[0].previewUrl).toBeUndefined()

    await batch
    expect(registry.chips[0]).toMatchObject({
      ref: 'plate.exr',
      mediaKind: 'image',
      uploading: false,
    })
    expect(registry.chips[0].previewUrl).toBeUndefined()
    expect(registry.chips[0].mediaUrl).toBeUndefined()
  })

  it('settles the upload before the stored preview lookup, then shows the preview', async () => {
    let resolvePreview: (url: string) => void = () => {}
    const registry = chipRegistry()
    const { addFiles } = useAttachment({
      upload: async () => ({ ref: 'plate.exr' }),
      resolveStoredPreview: () =>
        new Promise<string>((resolve) => {
          resolvePreview = resolve
        }),
      ...registry,
    })

    await expect(addFiles([fileOfSize('plate.exr', 1024, '')])).resolves.toBe(
      true,
    )
    expect(registry.chips[0]).toMatchObject({ uploading: false })
    expect(registry.chips[0].previewUrl).toBeUndefined()

    resolvePreview('/api/assets/preview-1/content')
    await vi.waitFor(() =>
      expect(registry.chips[0].previewUrl).toBe(
        '/api/assets/preview-1/content',
      ),
    )
  })

  it('reuses the prior upload when the same file is attached again', async () => {
    const upload = vi.fn(async (file: File) => ({
      ref: `uploaded_${file.name}`,
    }))
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, ...registry })

    await addFiles([identicalFile('cat.png', 1024)])
    await addFiles([identicalFile('cat.png', 1024)])

    expect(upload).toHaveBeenCalledOnce()
    expect(registry.chips.map(({ ref }) => ref)).toEqual([
      'uploaded_cat.png',
      'uploaded_cat.png',
    ])
  })

  it('uploads again when the same name and size carry different content', async () => {
    const upload = vi.fn(async (file: File) => ({
      ref: `uploaded_${file.name}`,
    }))
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, ...registry })

    await addFiles([identicalFile('cat.png', 1024)])
    const edited = identicalFile('cat.png', 1024)
    Object.defineProperty(edited, 'lastModified', { value: 1 })
    await addFiles([edited])

    expect(upload).toHaveBeenCalledTimes(2)
  })

  it('uploads distinct bytes even when all file metadata matches', async () => {
    const upload = vi
      .fn<(file: File) => Promise<{ ref: string }>>()
      .mockResolvedValueOnce({ ref: 'first.png' })
      .mockResolvedValueOnce({ ref: 'second.png' })
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, ...registry })

    await addFiles([
      new File(['cat-a'], 'cat.png', { lastModified: 0, type: 'image/png' }),
    ])
    await addFiles([
      new File(['cat-b'], 'cat.png', { lastModified: 0, type: 'image/png' }),
    ])

    expect(upload).toHaveBeenCalledTimes(2)
    expect(registry.chips.map(({ ref }) => ref)).toEqual([
      'first.png',
      'second.png',
    ])
  })

  it('keeps a successful upload without caching it when the hash read fails', async () => {
    const upload = vi.fn().mockResolvedValue({ ref: 'uploaded.png' })
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, ...registry })

    const first = new File(['first'], 'image.png', {
      type: 'image/png',
      lastModified: 0,
    })
    const other = new File(['other'], 'image.png', {
      type: 'image/png',
      lastModified: 0,
    })
    vi.spyOn(first, 'arrayBuffer').mockRejectedValue(
      new DOMException('unreadable', 'NotReadableError'),
    )
    vi.spyOn(other, 'arrayBuffer').mockRejectedValue(
      new DOMException('unreadable', 'NotReadableError'),
    )
    await addFiles([first])
    await addFiles([other])

    expect(upload).toHaveBeenCalledTimes(2)
    expect(registry.chips[0]?.ref).toBe('uploaded.png')
  })

  it('uploads the same file again once completed uploads are forgotten', async () => {
    const upload = vi.fn(async (file: File) => ({
      ref: `uploaded_${file.name}`,
    }))
    const registry = chipRegistry()
    const { addFiles, forgetUploads } = useAttachment({ upload, ...registry })

    await addFiles([identicalFile('cat.png', 1024)])
    forgetUploads()
    await addFiles([identicalFile('cat.png', 1024)])

    expect(upload).toHaveBeenCalledTimes(2)
  })

  it('does not reuse a cached upload forgotten while its hash is pending', async () => {
    const upload = vi
      .fn<(file: File) => Promise<{ ref: string }>>()
      .mockResolvedValueOnce({ ref: 'uploaded_before.png' })
      .mockResolvedValueOnce({ ref: 'uploaded_after.png' })
    const registry = chipRegistry()
    const { addFiles, forgetUploads } = useAttachment({ upload, ...registry })

    await addFiles([identicalFile('cat.png', 1024)])
    const matchingFile = identicalFile('cat.png', 1024)
    const matchingBytes = await matchingFile.arrayBuffer()
    let finishHash: (bytes: ArrayBuffer) => void = () => {}
    const arrayBuffer = vi
      .spyOn(matchingFile, 'arrayBuffer')
      .mockImplementation(
        () =>
          new Promise((resolve) => {
            finishHash = resolve
          }),
      )

    const pending = addFiles([matchingFile])
    expect(arrayBuffer).toHaveBeenCalledOnce()
    forgetUploads()
    finishHash(matchingBytes)
    await pending

    expect(upload).toHaveBeenCalledTimes(2)
    expect(registry.chips.map(({ ref }) => ref)).toEqual([
      'uploaded_before.png',
      'uploaded_after.png',
    ])
  })

  it('does not reuse an upload that finished after uploads were forgotten', async () => {
    let finishFirst: (result: { ref: string }) => void = () => {}
    const upload = vi
      .fn<(file: File) => Promise<{ ref: string }>>()
      .mockImplementationOnce(
        () =>
          new Promise((resolve) => {
            finishFirst = resolve
          }),
      )
      .mockResolvedValue({ ref: 'uploaded_again.png' })
    const registry = chipRegistry()
    const { addFiles, forgetUploads } = useAttachment({ upload, ...registry })

    const first = addFiles([identicalFile('cat.png', 1024)])
    forgetUploads()
    finishFirst({ ref: 'uploaded_before.png' })
    await first
    await addFiles([identicalFile('cat.png', 1024)])

    expect(upload).toHaveBeenCalledTimes(2)
    expect(registry.chips.map(({ ref }) => ref)).toEqual([
      'uploaded_before.png',
      'uploaded_again.png',
    ])
  })

  it('stages a deferred file before its source resolves', async () => {
    let resolveFile: (file: File | undefined) => void = () => {}
    const resolve = vi.fn(
      () =>
        new Promise<File | undefined>((done) => {
          resolveFile = done
        }),
    )
    const upload = vi.fn(async (file: File) => ({ ref: file.name }))
    const registry = chipRegistry()
    const { addDeferredFile } = useAttachment({ upload, ...registry })

    const pending = addDeferredFile('dropped.mp4', resolve)

    expect(registry.chips).toMatchObject([
      { name: 'dropped.mp4', ref: '', uploading: true },
    ])
    expect(upload).not.toHaveBeenCalled()

    resolveFile(fileOfSize('dropped.mp4', 1024, 'video/mp4'))
    await expect(pending).resolves.toBe('uploaded')
    expect(upload).toHaveBeenCalledOnce()
    expect(registry.chips[0]).toMatchObject({
      ref: 'dropped.mp4',
      uploading: false,
    })
  })

  it('removes a deferred chip when its source cannot be resolved', async () => {
    const upload = vi.fn()
    const registry = chipRegistry()
    const { addDeferredFile } = useAttachment({ upload, ...registry })

    await expect(
      addDeferredFile('missing.mp4', async () => undefined),
    ).resolves.toBe('fetch_failed')

    expect(registry.chips).toEqual([])
    expect(upload).not.toHaveBeenCalled()
  })

  it('keeps a deferred file of an unaccepted type as an invalid chip under its original label', async () => {
    const upload = vi.fn()
    const onError = vi.fn()
    const registry = chipRegistry()
    const { addDeferredFile } = useAttachment({ upload, onError, ...registry })

    await expect(
      addDeferredFile('My scan', async () =>
        fileOfSize('scan.pdf', MAX_ATTACHMENT_BYTES + 1),
      ),
    ).resolves.toBe('unsupported')

    expect(registry.chips).toMatchObject([
      {
        name: 'My scan',
        uploading: false,
        validationError: 'unsupported-type',
      },
    ])
    expect(upload).not.toHaveBeenCalled()
    expect(onError).not.toHaveBeenCalled()
  })

  it('retains a deferred file that fails validation without a duplicate warning', async () => {
    const upload = vi.fn()
    const onError = vi.fn()
    const registry = chipRegistry()
    const invalid = fileOfSize('renamed.mp4', 1024, 'video/mp4')
    const { addDeferredFile } = useAttachment({
      upload,
      validate: async () => false,
      onError,
      ...registry,
    })

    await expect(
      addDeferredFile('Beach clip', async () => invalid),
    ).resolves.toBe('failed')
    expect(onError).not.toHaveBeenCalled()
    expect(registry.chips).toMatchObject([
      {
        name: 'Beach clip',
        mediaKind: 'video',
        uploading: false,
        validationError: 'invalid-video',
      },
    ])
    expect(upload).not.toHaveBeenCalled()
  })

  it('removes an empty deferred chip without uploading or reporting', async () => {
    const upload = vi.fn()
    const onError = vi.fn()
    const registry = chipRegistry()
    const { addDeferredFile } = useAttachment({ upload, onError, ...registry })

    await expect(
      addDeferredFile('Blank canvas', async () => fileOfSize('blank.png', 0)),
    ).resolves.toBe('failed')

    expect(registry.chips).toEqual([])
    expect(upload).not.toHaveBeenCalled()
    expect(reportError).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      'Blank canvas is empty and could not be attached',
    )
  })

  it('removes an oversized deferred chip and reports the resolved limit', async () => {
    const upload = vi.fn()
    const onError = vi.fn()
    const registry = chipRegistry()
    const oversized = fileOfSize('large.mp4', 30 * 1024 * 1024 + 1, 'video/mp4')
    const { addDeferredFile } = useAttachment({
      upload,
      maxBytes: () => 30 * 1024 * 1024,
      onError,
      ...registry,
    })

    await expect(
      addDeferredFile('Long clip', async () => oversized),
    ).resolves.toBe('failed')

    expect(registry.chips).toEqual([])
    expect(upload).not.toHaveBeenCalled()
    expect(onError).toHaveBeenCalledWith('Long clip is larger than 30 MB')
  })

  it('uses the original chip label for a failed upload after switching drafts', async () => {
    const store = useAgentComposerStore()
    store.activateDraft('a')
    const onError = vi.fn()
    const { addDeferredFile } = useAttachment({
      upload: async () => {
        store.activateDraft('b')
        throw new Error('upload failed')
      },
      onError,
      staged: () => store.attachments,
      stagedForSource: store.attachmentsOwning,
      stage: store.addAttachment,
      update: store.updateAttachment,
      remove: store.removeAttachment,
    })

    await addDeferredFile('Holiday', async () => fileOfSize('photo.heic', 1024))

    expect(onError).toHaveBeenCalledWith('Holiday could not be uploaded')
  })

  it('names a failed deferred upload by its staged label', async () => {
    const registry = chipRegistry()
    const onError = vi.fn()
    const upload = vi.fn().mockRejectedValue(new Error('upload failed'))
    const { addDeferredFile } = useAttachment({ upload, onError, ...registry })

    await expect(
      addDeferredFile('Holiday', async () => fileOfSize('photo.heic', 1024)),
    ).resolves.toBe('failed')
    expect(registry.chips).toEqual([])
    expect(onError).toHaveBeenCalledWith('Holiday could not be uploaded')
  })

  it('removes the chip and surfaces the error when the upload fails', async () => {
    const privateFilename = 'private-cat.png'
    const privatePath = `/Users/alice/Secret/${privateFilename}`
    const error = new Error(`upload failed for ${privatePath}`)
    const upload = vi.fn().mockRejectedValue(error)
    const onError = vi.fn()
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, onError, ...registry })

    await addFiles([fileOfSize(privateFilename, 1024, 'image/png')])

    expect(registry.chips).toEqual([])
    expect(onError).toHaveBeenCalledOnce()
    expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
      surface: 'agent',
      errorType: 'agent_attachment_upload_failed',
      fingerprint: ['agent_attachment_upload_failed', 'unknown'],
      tags: {
        failure_kind: 'caught_unexpected',
        feature_area: 'agent',
        operation: 'save',
        outcome: 'failed',
        integration_target: 'assets',
        feature_flag: 'agent_panel',
        feature_flag_state: 'enabled',
        project_context: 'agent_composer',
        upload_failure_cause: 'unknown',
        upload_error_name: 'Error',
        file_type: 'image/png',
        file_size_bytes: 1024,
      },
    })
    const reportedError = vi.mocked(reportError).mock.calls[0][0] as Error
    expect(reportedError).not.toBe(error)
    expect(reportedError.message).toBe('Agent attachment upload failed')
    expect(`${reportedError.message}\n${reportedError.stack}`).not.toContain(
      privateFilename,
    )
    expect(`${reportedError.message}\n${reportedError.stack}`).not.toContain(
      privatePath,
    )
  })

  it.for([
    {
      label: 'an API error',
      cause: new AgentApiError('nope', 503, undefined),
      expectedCause: 'http_503',
    },
    {
      label: 'an unreadable response',
      cause: new AgentResponseUnreadableError(new Error('bad json')),
      expectedCause: 'unreadable_response',
    },
    {
      label: 'a network failure',
      cause: new TypeError('Failed to fetch'),
      expectedCause: 'network',
    },
    {
      label: 'a picked file the browser can no longer read',
      cause: new DOMException('unreadable', 'NotReadableError'),
      expectedCause: 'file_unreadable',
    },
    {
      label: 'a picked file that is gone or changed since it was picked',
      cause: new DOMException('gone', 'NotFoundError'),
      expectedCause: 'file_unreadable',
    },
    {
      label: 'an upload error with a timeout-like message',
      cause: new Error('Timed out after an upstream timeout'),
      expectedCause: 'unknown',
    },
  ])(
    'tags the upload failure cause for $label',
    async ({ cause, expectedCause }) => {
      const upload = vi.fn().mockRejectedValue(cause)
      const registry = chipRegistry()
      const { addFiles } = useAttachment({ upload, ...registry })

      await addFiles([fileOfSize('shot.png', 2048, 'image/png')])

      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          fingerprint: ['agent_attachment_upload_failed', expectedCause],
          tags: expect.objectContaining({
            upload_failure_cause: expectedCause,
            file_type: 'image/png',
            file_size_bytes: 2048,
          }),
        }),
      )
    },
  )

  it.for([
    {
      label: 'a DOMException',
      cause: new DOMException('denied', 'SecurityError'),
      expectedName: 'SecurityError',
    },
    {
      label: 'an Error subclass',
      cause: new RangeError('Array buffer allocation failed'),
      expectedName: 'RangeError',
    },
    {
      label: 'a thrown string',
      cause: 'boom /Users/alice/private.png',
      expectedName: 'string',
    },
    {
      label: 'a customer identifier used as an error name',
      cause: Object.assign(new Error('x'), { name: 'Customer_123' }),
      expectedName: 'unnamed',
    },
    {
      label: 'an error with a missing name',
      cause: Object.assign(new Error('x'), { name: undefined }),
      expectedName: 'unnamed',
    },
    {
      label: 'an error whose name is not a plain identifier',
      cause: Object.assign(new Error('x'), { name: '/Users/alice/x.png' }),
      expectedName: 'unnamed',
    },
  ])(
    'tags the original error name of an unclassified failure for $label',
    async ({ cause, expectedName }) => {
      const upload = vi.fn().mockRejectedValue(cause)
      const registry = chipRegistry()
      const { addFiles } = useAttachment({ upload, ...registry })

      await addFiles([fileOfSize('shot.png', 2048, 'image/png')])

      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          fingerprint: ['agent_attachment_upload_failed', 'unknown'],
          tags: expect.objectContaining({
            upload_failure_cause: 'unknown',
            upload_error_name: expectedName,
          }),
        }),
      )
    },
  )

  it('omits the error name tag for classified failures', async () => {
    const upload = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, ...registry })

    await addFiles([fileOfSize('shot.png', 2048, 'image/png')])

    expect(vi.mocked(reportError).mock.calls[0][1].tags).not.toHaveProperty(
      'upload_error_name',
    )
  })

  it('tells the user to save an unreadable file locally and reports it as a warning', async () => {
    const upload = vi
      .fn()
      .mockRejectedValue(new DOMException('unreadable', 'NotReadableError'))
    const onError = vi.fn()
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, onError, ...registry })

    await addFiles([fileOfSize('photo.jpg', 36470, 'image/jpeg')])

    expect(registry.chips).toEqual([])
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      'photo.jpg could not be read. Save it to your device, then attach it again.',
    )
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      expect.objectContaining({
        level: 'warning',
        fingerprint: ['agent_attachment_upload_failed', 'file_unreadable'],
      }),
    )
  })

  it('tells the user to sign in again on a 401 and keeps it out of Sentry', async () => {
    const upload = vi.fn().mockRejectedValue(
      new AgentApiError('invalid session cookie', 401, {
        code: 'UNAUTHORIZED',
        message: 'invalid session cookie',
      }),
    )
    const onError = vi.fn()
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, onError, ...registry })

    await addFiles([fileOfSize('photo.jpg', 6391862, 'image/jpeg')])

    expect(registry.chips).toEqual([])
    expect(upload).toHaveBeenCalledOnce()
    expect(onError).toHaveBeenCalledExactlyOnceWith(
      'photo.jpg could not be uploaded because your session ended. Sign in again, then attach the file.',
    )
    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      expect.any(Error),
      expect.objectContaining({
        level: 'warning',
        sentryMode: 'never',
        fingerprint: ['agent_attachment_upload_failed', 'http_401'],
        tags: expect.objectContaining({
          failure_kind: 'session_ended',
          upload_failure_cause: 'http_401',
          upload_error_code: 'UNAUTHORIZED',
        }),
      }),
    )
  })

  it.for([
    new AgentApiError('forbidden', 403, undefined),
    new AgentApiError('boom', 500, undefined),
  ])('still reports HTTP $status upload failures to Sentry', async (cause) => {
    const upload = vi.fn().mockRejectedValue(cause)
    const onError = vi.fn()
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, onError, ...registry })

    await addFiles([fileOfSize('shot.png', 2048, 'image/png')])

    const [, options] = vi.mocked(reportError).mock.calls[0]
    expect(options.sentryMode).toBeUndefined()
    expect(options.tags?.failure_kind).toBe('caught_unexpected')
    expect(onError).toHaveBeenCalledWith('shot.png could not be uploaded')
  })

  it('keeps other upload failures at error level', async () => {
    const upload = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, ...registry })

    await addFiles([fileOfSize('shot.png', 2048, 'image/png')])

    expect(vi.mocked(reportError).mock.calls[0][1].level).toBeUndefined()
  })

  it.for([
    { label: 'a dropped connection', cause: new TypeError('Failed to fetch') },
    {
      label: 'a gateway timeout',
      cause: new AgentApiError('gateway', 524, undefined),
    },
    {
      label: 'a request body cut off in transit',
      cause: new AgentApiError('rejected', 400, {
        code: '',
        message:
          'failed to parse multipart form: failed to read multipart: multipart: NextPart: EOF',
      }),
    },
  ])(
    'retries once after $label and settles the chip without reporting',
    async ({ cause }) => {
      const upload = vi
        .fn()
        .mockRejectedValueOnce(cause)
        .mockResolvedValueOnce({ ref: 'shot-server.png' })
      const onError = vi.fn()
      const registry = chipRegistry()
      const { addFiles } = useAttachment({ upload, onError, ...registry })

      await addFiles([fileOfSize('shot.png', 2048, 'image/png')])

      expect(upload).toHaveBeenCalledTimes(2)
      expect(registry.chips).toMatchObject([
        { name: 'shot.png', ref: 'shot-server.png', uploading: false },
      ])
      expect(onError).not.toHaveBeenCalled()
      expect(reportError).not.toHaveBeenCalled()
    },
  )

  it('reports a transient failure that repeats on the retry', async () => {
    const upload = vi.fn().mockRejectedValue(new TypeError('Failed to fetch'))
    const onError = vi.fn()
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, onError, ...registry })

    await addFiles([fileOfSize('shot.png', 2048, 'image/png')])

    expect(upload).toHaveBeenCalledTimes(2)
    expect(registry.chips).toEqual([])
    expect(onError).toHaveBeenCalledOnce()
    expect(reportError).toHaveBeenCalledOnce()
  })

  it.for([
    {
      label: 'a file the server cannot decode',
      cause: new AgentApiError('rejected', 400, {
        code: '',
        message: 'image decode failed for shot.png: unexpected EOF',
      }),
    },
    {
      label: 'a decode failure for a file named like the parser error',
      cause: new AgentApiError('rejected', 400, {
        code: '',
        message: 'image decode failed for multipart.png: unexpected EOF',
      }),
    },
    { label: 'a server error', cause: new AgentApiError('boom', 500, {}) },
    { label: 'an unexpected error', cause: new Error('nope') },
  ])('does not retry $label', async ({ cause }) => {
    const upload = vi.fn().mockRejectedValue(cause)
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, ...registry })

    await addFiles([fileOfSize('shot.png', 2048, 'image/png')])

    expect(upload).toHaveBeenCalledOnce()
    expect(reportError).toHaveBeenCalledOnce()
  })

  it('does not retry an upload cancelled while waiting to retry', async () => {
    vi.useFakeTimers()
    try {
      const upload = vi
        .fn()
        .mockRejectedValueOnce(new TypeError('Failed to fetch'))
        .mockResolvedValueOnce({ ref: 'late.png' })
      const registry = chipRegistry()
      const { addFiles, cancelUpload } = useAttachment({
        upload,
        ...registry,
      })

      const pending = addFiles([fileOfSize('shot.png', 2048, 'image/png')])
      await vi.waitFor(() => expect(upload).toHaveBeenCalledOnce())
      await vi.advanceTimersByTimeAsync(500)
      cancelUpload(registry.chips[0].id)
      await vi.runAllTimersAsync()
      await pending

      expect(upload).toHaveBeenCalledOnce()
      expect(registry.chips).toEqual([])
      expect(reportError).not.toHaveBeenCalled()
    } finally {
      vi.useRealTimers()
    }
  })

  it('tags the backend error code and a file-free error detail for an HTTP failure', async () => {
    const upload = vi.fn().mockRejectedValue(
      new AgentApiError('rejected', 400, {
        error:
          'Invalid image file holiday-shot.png at /data/inputs/u1/x.png: cannot identify image',
        code: 'invalid_image',
      }),
    )
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, ...registry })

    await addFiles([fileOfSize('holiday-shot.png', 2048, 'image/png')])

    const options = vi.mocked(reportError).mock.calls[0][1]
    expect(options.tags).toMatchObject({
      upload_failure_cause: 'http_400',
      upload_error_code: 'invalid_image',
      upload_error_detail:
        'Invalid image file <file> at <redacted> cannot identify image',
    })
    expect(JSON.stringify(options.tags)).not.toContain('holiday-shot')
    expect(JSON.stringify(options.tags)).not.toContain('/data/inputs')
  })

  it('tags the detail from an ingest upload error body with an empty code', async () => {
    const upload = vi.fn().mockRejectedValue(
      new AgentApiError('rejected', 400, {
        code: '',
        message: 'image decode failed for holiday-shot.png: unexpected EOF',
      }),
    )
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, ...registry })

    await addFiles([fileOfSize('holiday-shot.png', 2048, 'image/png')])

    const tags = vi.mocked(reportError).mock.calls[0][1].tags
    expect(tags).toMatchObject({
      upload_failure_cause: 'http_400',
      upload_error_detail: 'image decode failed for <file>: unexpected EOF',
    })
    expect(tags).not.toHaveProperty('upload_error_code')
  })

  it('bounds an overlong upload error message before redacting it', async () => {
    const upload = vi.fn().mockRejectedValue(
      new AgentApiError('rejected', 400, {
        code: '',
        message: `bad ${'!'.repeat(80_000)}x`,
      }),
    )
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, ...registry })

    await addFiles([fileOfSize('shot.png', 2048, 'image/png')])

    const detail = String(
      vi.mocked(reportError).mock.calls[0][1].tags?.upload_error_detail,
    )
    expect(detail).toBe('bad')
  })

  it('never leaks a word split by the length bound', async () => {
    const upload = vi.fn().mockRejectedValue(
      new AgentApiError('rejected', 400, {
        code: '',
        message: `${' '.repeat(470)}decode failed ${'a'.repeat(460)} patient-confidential`,
      }),
    )
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, ...registry })

    await addFiles([fileOfSize('shot.png', 2048, 'image/png')])

    const detail = String(
      vi.mocked(reportError).mock.calls[0][1].tags?.upload_error_detail,
    )
    expect(detail.startsWith('decode failed')).toBe(true)
    expect(detail).not.toContain('patient')
  })

  it('redacts a file name that sits past the detail length cap', async () => {
    const upload = vi.fn().mockRejectedValue(
      new AgentApiError('rejected', 400, {
        code: '',
        message: `${'a'.repeat(460)}.png patient confidential.png`,
      }),
    )
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, ...registry })

    await addFiles([fileOfSize('patient confidential.png', 2048, 'image/png')])

    expect(
      vi.mocked(reportError).mock.calls[0][1].tags?.upload_error_detail,
    ).toBe('<redacted> <file>')
  })

  it.for([
    {
      label: 'a network failure',
      cause: new TypeError('Failed to fetch'),
    },
    {
      label: 'an HTTP failure without a JSON error body',
      cause: new AgentApiError(
        'Agent request failed (HTTP 524)',
        524,
        undefined,
      ),
    },
    {
      label: 'an HTTP failure with a non-token code',
      cause: new AgentApiError('x', 500, { code: 'Bad Code with spaces' }),
    },
  ])(
    'omits the backend error code and detail for $label',
    async ({ cause }) => {
      const upload = vi.fn().mockRejectedValue(cause)
      const registry = chipRegistry()
      const { addFiles } = useAttachment({ upload, ...registry })

      await addFiles([fileOfSize('shot.png', 2048, 'image/png')])

      const tags = vi.mocked(reportError).mock.calls[0][1].tags
      expect(tags).not.toHaveProperty('upload_error_code')
      expect(tags).not.toHaveProperty('upload_error_detail')
    },
  )

  it.for([
    { label: 'empty', fileType: '' },
    { label: 'overlong', fileType: `application/${'x'.repeat(128)}` },
  ])(
    'reports a $label browser-provided MIME type as unknown',
    async ({ fileType }) => {
      const upload = vi.fn().mockRejectedValue(new Error('upload failed'))
      const registry = chipRegistry()
      const { addFiles } = useAttachment({ upload, ...registry })

      await addFiles([fileOfSize('notes.txt', 128, fileType)])

      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          tags: expect.objectContaining({
            file_type: 'unknown',
            file_size_bytes: 128,
          }),
        }),
      )
    },
  )

  it('does not report a path from a constructed MIME parameter', async () => {
    const privatePath = '/Users/alice/Secret/private.txt'
    const upload = vi.fn().mockRejectedValue(new Error('upload failed'))
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, ...registry })

    await addFiles([
      fileOfSize('notes.txt', 128, `text/plain; name="${privatePath}"`),
    ])

    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        tags: expect.objectContaining({ file_type: 'unknown' }),
      }),
    )
    expect(JSON.stringify(vi.mocked(reportError).mock.calls)).not.toContain(
      privatePath,
    )
  })

  it('tags an aborted-by-timeout upload with the timeout failure cause', async () => {
    vi.useFakeTimers()
    try {
      const upload = vi.fn(() => new Promise<{ ref: string }>(() => {}))
      const registry = chipRegistry()
      const { addFiles } = useAttachment({
        upload,
        uploadTimeoutMs: 1000,
        ...registry,
      })

      const pending = addFiles([fileOfSize('stuck.png', 512, 'image/png')])
      await vi.advanceTimersByTimeAsync(1000)
      await pending

      expect(reportError).toHaveBeenCalledWith(
        expect.any(Error),
        expect.objectContaining({
          tags: expect.objectContaining({
            upload_failure_cause: 'timeout',
            file_type: 'image/png',
            file_size_bytes: 512,
          }),
        }),
      )
    } finally {
      vi.useRealTimers()
    }
  })

  it('tags a non-cancelled AbortError upload with the aborted failure cause', async () => {
    const upload = vi
      .fn()
      .mockRejectedValue(new DOMException('request aborted', 'AbortError'))
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, ...registry })

    await addFiles([fileOfSize('shot.png', 512, 'image/png')])

    expect(reportError).toHaveBeenCalledWith(
      expect.any(Error),
      expect.objectContaining({
        tags: expect.objectContaining({
          upload_failure_cause: 'aborted',
          file_type: 'image/png',
          file_size_bytes: 512,
        }),
      }),
    )
  })

  it('keeps earlier settled chips and continues the batch when one upload fails', async () => {
    const upload = vi
      .fn()
      .mockResolvedValueOnce({ ref: 'a.png' })
      .mockRejectedValueOnce(new Error('boom'))
      .mockResolvedValueOnce({ ref: 'c.png' })
    const onError = vi.fn()
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, onError, ...registry })

    await addFiles([
      fileOfSize('a.png', 10),
      fileOfSize('b.png', 10),
      fileOfSize('c.png', 10),
    ])

    expect(registry.chips.map((chip) => chip.ref)).toEqual(['a.png', 'c.png'])
    expect(registry.chips.every((chip) => chip.uploading === false)).toBe(true)
    expect(onError).toHaveBeenCalledWith('b.png could not be uploaded')
  })

  it('keeps a dropped folder from saturating the connection pool', async () => {
    const resolvers: Array<(result: { ref: string }) => void> = []
    const upload = vi.fn(() => {
      return new Promise<{ ref: string }>((resolve) => {
        resolvers.push(resolve)
      })
    })
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, ...registry })

    const pending = addFiles(
      Array.from({ length: 8 }, (_unused, index) =>
        fileOfSize(`${index}.png`, 1),
      ),
    )

    expect(registry.chips).toHaveLength(8)
    expect(upload).toHaveBeenCalledTimes(3)

    resolvers[0]({ ref: '0.png' })
    await vi.waitFor(() => expect(upload).toHaveBeenCalledTimes(4))

    await vi.waitFor(() => {
      for (const resolve of resolvers) resolve({ ref: 'done' })
      expect(upload).toHaveBeenCalledTimes(8)
    })
    await pending
  })

  it('shares three upload slots across overlapping selections and deferred assets', async () => {
    let release = () => {}
    const gate = new Promise<void>((resolve) => {
      release = resolve
    })
    let active = 0
    let peak = 0
    const upload = vi.fn(async (file: File) => {
      active += 1
      peak = Math.max(peak, active)
      await gate
      active -= 1
      return { ref: file.name }
    })
    const registry = chipRegistry()
    const { addFiles, addDeferredFile } = useAttachment({
      upload,
      ...registry,
    })

    const first = addFiles(
      ['a.png', 'b.png', 'c.png'].map((name) => fileOfSize(name, 1)),
    )
    const second = addFiles(
      ['d.png', 'e.png', 'f.png'].map((name) => fileOfSize(name, 1)),
    )
    const deferred = addDeferredFile('g.png', async () =>
      fileOfSize('g.png', 1),
    )
    await Promise.resolve()
    const startedBeforeRelease = upload.mock.calls.length
    release()
    await Promise.all([first, second, deferred])

    expect(startedBeforeRelease).toBe(3)
    expect(peak).toBe(3)
    expect(registry.chips.map(({ ref }) => ref)).toEqual([
      'a.png',
      'b.png',
      'c.png',
      'd.png',
      'e.png',
      'f.png',
      'g.png',
    ])
  })

  it('scales the upload deadline to the file size', async () => {
    vi.useFakeTimers()
    try {
      let signal: AbortSignal | undefined
      const upload = vi.fn((_file: File, uploadSignal: AbortSignal) => {
        signal = uploadSignal
        return new Promise<{ ref: string }>(() => {})
      })
      const registry = chipRegistry()
      const { addFiles } = useAttachment({
        upload,
        maxBytes: () => 200 * 1024 * 1024,
        ...registry,
      })

      const pending = addFiles([fileOfSize('big.png', 100 * 1024 * 1024)])
      await vi.advanceTimersByTimeAsync(5 * 60 * 1000)

      expect(signal?.aborted).toBe(false)

      await vi.advanceTimersByTimeAsync(60 * 60 * 1000)
      await pending
      expect(signal?.aborted).toBe(true)
    } finally {
      vi.useRealTimers()
    }
  })

  it('aborts a cancelled upload without reporting it as a failure', async () => {
    let signal: AbortSignal | undefined
    const upload = vi.fn((_file: File, uploadSignal: AbortSignal) => {
      signal = uploadSignal
      return new Promise<{ ref: string }>((_resolve, reject) => {
        uploadSignal.addEventListener('abort', () =>
          reject(uploadSignal.reason),
        )
      })
    })
    const onError = vi.fn()
    const registry = chipRegistry()
    const { addFiles, cancelUpload } = useAttachment({
      upload,
      onError,
      ...registry,
    })

    const pending = addFiles([fileOfSize('cat.png', 1024)])
    cancelUpload(registry.chips[0].id)
    expect(registry.chips).toEqual([])
    await pending

    expect(signal?.aborted).toBe(true)
    expect(registry.chips).toEqual([])
    expect(onError).not.toHaveBeenCalled()
  })

  it('never starts an upload cancelled while it waited in the queue', async () => {
    const resolvers: Array<() => void> = []
    const upload = vi.fn((file: File) => {
      return new Promise<{ ref: string }>((resolve) => {
        resolvers.push(() => resolve({ ref: file.name }))
      })
    })
    const onError = vi.fn()
    const registry = chipRegistry()
    const { addFiles, cancelUpload } = useAttachment({
      upload,
      onError,
      ...registry,
    })

    const pending = addFiles(
      Array.from({ length: 4 }, (_unused, index) =>
        fileOfSize(`${index}.png`, 1),
      ),
    )
    const queued = registry.chips[3]
    cancelUpload(queued.id)
    expect(registry.chips.map(({ name }) => name)).toEqual([
      '0.png',
      '1.png',
      '2.png',
    ])

    await vi.waitFor(() => {
      for (const resolve of resolvers) resolve()
      expect(upload).toHaveBeenCalledTimes(3)
    })
    await pending

    expect(upload).toHaveBeenCalledTimes(3)
    expect(onError).not.toHaveBeenCalled()
  })

  it('removes active and queued uploads synchronously when the panel goes away', async () => {
    const signals: AbortSignal[] = []
    const upload = vi.fn((_file: File, uploadSignal: AbortSignal) => {
      signals.push(uploadSignal)
      return new Promise<{ ref: string }>((_resolve, reject) => {
        uploadSignal.addEventListener('abort', () =>
          reject(uploadSignal.reason),
        )
      })
    })
    const registry = chipRegistry()
    const { addFiles, cancelAllUploads } = useAttachment({
      upload,
      ...registry,
    })

    const pending = addFiles(
      ['a.png', 'b.png', 'c.png', 'queued.png'].map((name) =>
        fileOfSize(name, 1),
      ),
    )
    cancelAllUploads()
    expect(registry.chips).toEqual([])
    await pending

    expect(signals.map(({ aborted }) => aborted)).toEqual([true, true, true])
    expect(registry.chips).toEqual([])
  })

  it('removes a deferred chip whose source never resolves', async () => {
    vi.useFakeTimers()
    try {
      const upload = vi.fn()
      const onError = vi.fn()
      const registry = chipRegistry()
      const { addDeferredFile } = useAttachment({
        upload,
        onError,
        ...registry,
      })

      let fetchSignal: AbortSignal | undefined
      const pending = addDeferredFile('stuck.mp4', (signal) => {
        fetchSignal = signal
        return new Promise<File | undefined>(() => {})
      })
      await vi.advanceTimersByTimeAsync(60 * 1000)

      await expect(pending).resolves.toBe('fetch_failed')
      expect(fetchSignal?.aborted).toBe(true)
      expect(registry.chips).toEqual([])
      expect(upload).not.toHaveBeenCalled()
      expect(onError).not.toHaveBeenCalled()
      expect(reportError).toHaveBeenCalledWith(expect.any(Error), {
        surface: 'agent',
        errorType: 'agent_attachment_fetch_failed',
        fingerprint: ['agent_attachment_fetch_failed', 'timeout'],
        tags: expect.objectContaining({
          feature_area: 'agent',
          integration_target: 'assets',
          outcome: 'failed',
          upload_failure_cause: 'timeout',
          file_type: 'unknown',
          file_size_bytes: -1,
        }),
      })
    } finally {
      vi.useRealTimers()
    }
  })

  it.for(['rejected', 'oversized', 'missing', 'unsupported'] as const)(
    'ignores a %s deferred source after cancellation',
    async (outcome) => {
      let resolveSource: (file: File | undefined) => void = () => {}
      let rejectSource: (cause: Error) => void = () => {}
      const source = new Promise<File | undefined>((resolve, reject) => {
        resolveSource = resolve
        rejectSource = reject
      })
      const upload = vi.fn()
      const onError = vi.fn()
      const registry = chipRegistry()
      const { addDeferredFile, cancelAllUploads } = useAttachment({
        upload,
        onError,
        ...registry,
      })
      const pending = addDeferredFile('cancelled.png', () => source)
      cancelAllUploads()
      const finish = {
        rejected: () => rejectSource(new Error('source failed')),
        oversized: () =>
          resolveSource(fileOfSize('cancelled.png', MAX_ATTACHMENT_BYTES + 1)),
        missing: () => resolveSource(undefined),
        unsupported: () => resolveSource(fileOfSize('cancelled.pdf', 1)),
      }
      finish[outcome]()

      await expect(pending).resolves.toBe('cancelled')
      expect(registry.chips).toEqual([])
      expect(upload).not.toHaveBeenCalled()
      expect(onError).not.toHaveBeenCalled()
      expect(reportError).not.toHaveBeenCalled()
    },
  )

  it('signals a settled batch once, not once per file', async () => {
    const upload = vi.fn(async (file: File) => ({ ref: file.name }))
    const onUploaded = vi.fn()
    const registry = chipRegistry()
    const { addFiles } = useAttachment({ upload, onUploaded, ...registry })

    await addFiles([
      fileOfSize('a.png', 1),
      fileOfSize('b.png', 1),
      fileOfSize('c.png', 1),
    ])

    expect(onUploaded).toHaveBeenCalledOnce()
  })

  describe('per-draft upload concurrency (T1-15)', () => {
    let activeUploader:
      | {
          settleAll: () => Promise<void>
        }
      | undefined

    function createDeferredUploader(
      refFor: (name: string) => string = (name) => name,
    ) {
      const started: string[] = []
      const pending = new Map<string, () => void>()
      const batches: Promise<unknown>[] = []
      const upload = vi.fn(
        (file: File) =>
          new Promise<{ ref: string }>((resolve) => {
            started.push(file.name)
            pending.set(file.name, () => {
              pending.delete(file.name)
              resolve({ ref: refFor(file.name) })
            })
          }),
      )
      const uploader = {
        upload,
        started,
        pendingCount: () => pending.size,
        track: <T>(batch: Promise<T>): Promise<T> => {
          batches.push(batch)
          return batch
        },
        finish: (name: string) => {
          pending.get(name)?.()
        },
        settleAll: async () => {
          for (const resolve of pending.values()) resolve()
          await Promise.allSettled(batches)
        },
      }
      activeUploader = uploader
      return uploader
    }

    afterEach(async () => {
      await activeUploader?.settleAll()
      activeUploader = undefined
    })

    it('UQ-01 UQ-02: starts a new upload in another draft at once while the left draft holds three in flight', async () => {
      let currentDraft = 'thread:a'
      const uploader = createDeferredUploader()
      const registry = chipRegistry()
      const { addFiles } = useAttachment({
        upload: uploader.upload,
        draftScope: () => currentDraft,
        ...registry,
      })

      void uploader.track(
        addFiles([
          fileOfSize('a1.png', 1),
          fileOfSize('a2.png', 1),
          fileOfSize('a3.png', 1),
        ]),
      )
      await vi.waitFor(() =>
        expect(uploader.started).toEqual(['a1.png', 'a2.png', 'a3.png']),
      )

      currentDraft = 'blank:tab-b'
      void uploader.track(addFiles([fileOfSize('b1.png', 1)]))
      await Promise.resolve()

      expect(uploader.started).toEqual(['a1.png', 'a2.png', 'a3.png', 'b1.png'])
    })

    it('UQ-03: caps concurrent uploads within one draft at three', async () => {
      const uploader = createDeferredUploader()
      const registry = chipRegistry()
      const { addFiles } = useAttachment({
        upload: uploader.upload,
        draftScope: () => 'thread:a',
        ...registry,
      })

      void uploader.track(
        addFiles([
          fileOfSize('a1.png', 1),
          fileOfSize('a2.png', 1),
          fileOfSize('a3.png', 1),
          fileOfSize('a4.png', 1),
        ]),
      )
      await vi.waitFor(() => expect(uploader.started).toHaveLength(3))
      await Promise.resolve()
      expect(uploader.started).toEqual(['a1.png', 'a2.png', 'a3.png'])

      uploader.finish('a1.png')
      await vi.waitFor(() => expect(uploader.started).toHaveLength(4))
      expect(uploader.started).toEqual(['a1.png', 'a2.png', 'a3.png', 'a4.png'])
    })

    it('UQ-04: delivers a kept draft upload completion only to its own draft', async () => {
      const store = useAgentComposerStore()
      let currentDraft = 'thread:a'
      const uploader = createDeferredUploader((name) => `uploaded-${name}`)
      const { addFiles } = useAttachment({
        upload: uploader.upload,
        draftScope: () => currentDraft,
        staged: () => store.attachments,
        stage: store.addAttachment,
        update: store.updateAttachment,
        remove: store.removeAttachment,
      })
      store.activateDraft('thread:a')
      const batchA = uploader.track(
        addFiles([
          fileOfSize('a1.png', 1),
          fileOfSize('a2.png', 1),
          fileOfSize('a3.png', 1),
        ]),
      )
      await vi.waitFor(() => expect(uploader.pendingCount()).toBe(3))

      currentDraft = 'thread:b'
      store.activateDraft('thread:b')
      const batchB = uploader.track(addFiles([fileOfSize('b1.png', 1)]))
      await vi.waitFor(() => expect(uploader.pendingCount()).toBe(4))

      uploader.finish('a1.png')
      uploader.finish('a2.png')
      uploader.finish('a3.png')
      await batchA

      expect(store.attachments.map(({ name }) => name)).toEqual(['b1.png'])

      uploader.finish('b1.png')
      await batchB

      store.activateDraft('thread:a')
      expect(
        store.attachments.map(({ ref, uploading }) => ({ ref, uploading })),
      ).toEqual([
        { ref: 'uploaded-a1.png', uploading: false },
        { ref: 'uploaded-a2.png', uploading: false },
        { ref: 'uploaded-a3.png', uploading: false },
      ])
    })
  })
})
