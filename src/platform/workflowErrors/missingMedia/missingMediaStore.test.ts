import { describe, expect, it } from 'vitest'
import { watch } from 'vue'

import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { useTemplateInputDownloadStore } from '@/platform/workflow/templates/stores/templateInputDownloadStore'

import { useSettingStore } from '@/platform/settings/settingStore'
import { useMissingMediaStore } from './missingMediaStore'
import type { MissingMediaCandidate } from './types'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { releaseRootGraph } from '@/core/graph/rootGraphRelease'

const ROOT = toRootGraphId('11111111-1111-4111-8111-111111111111')
const OTHER_ROOT = toRootGraphId('22222222-2222-4222-8222-222222222222')

function makeCandidate(
  nodeId: string,
  name: string,
  mediaType: 'image' | 'video' | 'audio' = 'image'
): MissingMediaCandidate {
  return {
    nodeId,
    nodeType: 'LoadImage',
    widgetName: 'image',
    mediaType,
    name,
    isMissing: true
  }
}

describe('useMissingMediaStore', () => {
  it('starts with no missing media', () => {
    const store = useMissingMediaStore()
    expect(store.missingMediaCandidatesFor(ROOT)).toBeNull()
    expect(store.hasMissingMedia(ROOT)).toBe(false)
    expect(store.missingMediaCount(ROOT)).toBe(0)
  })

  it('hides derived state while the missing media warning is off', () => {
    const settingStore = useSettingStore()
    const store = useMissingMediaStore()
    store.setMissingMedia(ROOT, [makeCandidate('1', 'photo.png')])
    expect(store.hasMissingMedia(ROOT)).toBe(true)

    settingStore.settingValues['Comfy.Workflow.ShowMissingMediaWarning'] = false

    expect(store.missingMediaCandidatesFor(ROOT)).toHaveLength(1)
    expect(store.visibleMissingMediaCandidatesFor(ROOT)).toBeNull()
    expect(store.hasMissingMedia(ROOT)).toBe(false)
    expect(store.missingMediaNodeIds(ROOT).size).toBe(0)

    settingStore.settingValues['Comfy.Workflow.ShowMissingMediaWarning'] = true

    expect(store.hasMissingMedia(ROOT)).toBe(true)
  })

  it('setMissingMedia populates candidates', () => {
    const store = useMissingMediaStore()
    const candidates = [makeCandidate('1', 'photo.png')]

    store.setMissingMedia(ROOT, candidates)

    expect(store.missingMediaCandidatesFor(ROOT)).toHaveLength(1)
    expect(store.hasMissingMedia(ROOT)).toBe(true)
    expect(store.missingMediaCount(ROOT)).toBe(1)
  })

  it('does not surface a template input while its managed download is active', () => {
    useTemplateInputDownloadStore().updateProgress({
      downloadId: 'download-1',
      filename: 'photo.png',
      progress: 0.25,
      status: 'downloading',
      templateInputs: [{ templateId: 'template-a', assetId: 'asset-a' }]
    })
    const store = useMissingMediaStore()
    store.setMissingMedia(ROOT, [makeCandidate('1', 'photo.png')])

    expect(store.missingMediaCandidatesFor(ROOT)).toHaveLength(1)
    expect(store.hasMissingMedia(ROOT)).toBe(false)
    expect(store.missingMediaCount(ROOT)).toBe(0)
  })

  it('setMissingMedia with empty array clears state', () => {
    const store = useMissingMediaStore()
    store.setMissingMedia(ROOT, [makeCandidate('1', 'photo.png')])
    store.setMissingMedia(ROOT, [])

    expect(store.missingMediaCandidatesFor(ROOT)).toBeNull()
    expect(store.hasMissingMedia(ROOT)).toBe(false)
  })

  it('clearMissingMedia resets candidates and aborts verification', () => {
    const store = useMissingMediaStore()
    store.setMissingMedia(ROOT, [
      makeCandidate('1', 'photo.png'),
      makeCandidate('2', 'clip.mp4', 'video')
    ])
    const controller = store.createVerificationAbortController(ROOT)

    store.clearMissingMedia(ROOT)

    expect(store.missingMediaCandidatesFor(ROOT)).toBeNull()
    expect(store.hasMissingMedia(ROOT)).toBe(false)
    expect(store.missingMediaCount(ROOT)).toBe(0)
    expect(controller.signal.aborted).toBe(true)
  })

  it('missingMediaNodeIds tracks unique node IDs', () => {
    const store = useMissingMediaStore()
    store.setMissingMedia(ROOT, [
      makeCandidate('1', 'photo.png'),
      makeCandidate('1', 'other.png'),
      makeCandidate('2', 'clip.mp4', 'video')
    ])

    expect(store.missingMediaNodeIds(ROOT).size).toBe(2)
    expect(store.missingMediaNodeIds(ROOT).has('1')).toBe(true)
    expect(store.missingMediaNodeIds(ROOT).has('2')).toBe(true)
  })

  it('removeMissingMediaByWidget removes matching node+widget entry', () => {
    const store = useMissingMediaStore()
    store.setMissingMedia(ROOT, [
      makeCandidate('1', 'photo.png'),
      makeCandidate('2', 'clip.mp4', 'video')
    ])

    store.removeMissingMediaByWidget(ROOT, '1', 'image')

    expect(store.missingMediaCandidatesFor(ROOT)).toHaveLength(1)
    expect(store.missingMediaCandidatesFor(ROOT)![0].name).toBe('clip.mp4')
  })

  it('removeMissingMediaByWidget nulls candidates when last entry removed', () => {
    const store = useMissingMediaStore()
    store.setMissingMedia(ROOT, [makeCandidate('1', 'photo.png')])

    store.removeMissingMediaByWidget(ROOT, '1', 'image')

    expect(store.missingMediaCandidatesFor(ROOT)).toBeNull()
    expect(store.hasMissingMedia(ROOT)).toBe(false)
  })

  it('removeMissingMediaByWidget ignores non-matching entries', () => {
    const store = useMissingMediaStore()
    store.setMissingMedia(ROOT, [makeCandidate('1', 'photo.png')])

    store.removeMissingMediaByWidget(ROOT, '99', 'image')

    expect(store.missingMediaCandidatesFor(ROOT)).toHaveLength(1)
  })

  it('does not notify readers when a removal matches nothing', () => {
    const store = useMissingMediaStore()
    store.setMissingMedia(ROOT, [makeCandidate('1', 'photo.png')])
    const onChange = vi.fn()
    const stop = watch(() => store.missingMediaCandidatesFor(ROOT), onChange, {
      flush: 'sync'
    })

    store.removeMissingMediaByWidget(ROOT, '99', 'image')
    store.removeMissingMediaByNodeId(ROOT, '99')
    stop()

    expect(onChange).not.toHaveBeenCalled()
  })

  it('createVerificationAbortController aborts previous controller', () => {
    const store = useMissingMediaStore()
    const first = store.createVerificationAbortController(ROOT)
    expect(first.signal.aborted).toBe(false)

    store.createVerificationAbortController(ROOT)
    expect(first.signal.aborted).toBe(true)
  })

  describe('addMissingMedia', () => {
    it('appends to existing candidates', () => {
      const store = useMissingMediaStore()
      store.setMissingMedia(ROOT, [makeCandidate('1', 'photo.png')])

      store.addMissingMedia(ROOT, [makeCandidate('2', 'clip.mp4', 'video')])

      expect(store.missingMediaCandidatesFor(ROOT)).toHaveLength(2)
      expect(store.missingMediaCandidatesFor(ROOT)![0].name).toBe('photo.png')
      expect(store.missingMediaCandidatesFor(ROOT)![1].name).toBe('clip.mp4')
    })

    it('works when store is empty (candidates are null)', () => {
      const store = useMissingMediaStore()
      expect(store.missingMediaCandidatesFor(ROOT)).toBeNull()

      store.addMissingMedia(ROOT, [makeCandidate('1', 'photo.png')])

      expect(store.missingMediaCandidatesFor(ROOT)).toHaveLength(1)
      expect(store.hasMissingMedia(ROOT)).toBe(true)
    })

    it('does nothing when given empty array', () => {
      const store = useMissingMediaStore()
      store.setMissingMedia(ROOT, [makeCandidate('1', 'photo.png')])

      store.addMissingMedia(ROOT, [])

      expect(store.missingMediaCandidatesFor(ROOT)).toHaveLength(1)
    })
  })

  describe('removeMissingMediaByNodeId', () => {
    it('removes all candidates matching the nodeId', () => {
      const store = useMissingMediaStore()
      store.setMissingMedia(ROOT, [
        makeCandidate('1', 'photo.png'),
        makeCandidate('1', 'other.png'),
        makeCandidate('2', 'clip.mp4', 'video')
      ])

      store.removeMissingMediaByNodeId(ROOT, '1')

      expect(store.missingMediaCandidatesFor(ROOT)).toHaveLength(1)
      expect(store.missingMediaCandidatesFor(ROOT)![0].name).toBe('clip.mp4')
    })

    it('keeps candidates with non-matching nodeId', () => {
      const store = useMissingMediaStore()
      store.setMissingMedia(ROOT, [makeCandidate('1', 'photo.png')])

      store.removeMissingMediaByNodeId(ROOT, '99')

      expect(store.missingMediaCandidatesFor(ROOT)).toHaveLength(1)
    })

    it('sets candidates to null when all are removed', () => {
      const store = useMissingMediaStore()
      store.setMissingMedia(ROOT, [
        makeCandidate('1', 'photo.png'),
        makeCandidate('1', 'other.png')
      ])

      store.removeMissingMediaByNodeId(ROOT, '1')

      expect(store.missingMediaCandidatesFor(ROOT)).toBeNull()
      expect(store.hasMissingMedia(ROOT)).toBe(false)
    })

    it('does nothing when candidates are null', () => {
      const store = useMissingMediaStore()
      store.removeMissingMediaByNodeId(ROOT, '1')
      expect(store.missingMediaCandidatesFor(ROOT)).toBeNull()
    })

    it('does not remove a node whose id only shares a numeric prefix', () => {
      const store = useMissingMediaStore()
      store.setMissingMedia(ROOT, [
        makeCandidate('65', 'matching.png'),
        makeCandidate('650', 'numeric-sibling.png')
      ])

      store.removeMissingMediaByNodeId(ROOT, '65')

      expect(store.missingMediaCandidatesFor(ROOT)).toHaveLength(1)
      expect(store.missingMediaCandidatesFor(ROOT)![0].name).toBe(
        'numeric-sibling.png'
      )
    })
  })

  describe('removeMissingMediaByPrefix', () => {
    it('removes all candidates whose nodeId starts with the prefix', () => {
      const store = useMissingMediaStore()
      store.setMissingMedia(ROOT, [
        makeCandidate('65:70:63', 'a.png'),
        makeCandidate('65:70:64', 'b.png'),
        makeCandidate('65:80:5', 'c.png')
      ])

      store.removeMissingMediaByPrefix(ROOT, '65:70:')

      expect(store.missingMediaCandidatesFor(ROOT)).toHaveLength(1)
      expect(store.missingMediaCandidatesFor(ROOT)![0].nodeId).toBe('65:80:5')
    })

    it('removes deeply nested interior nodes under the container', () => {
      const store = useMissingMediaStore()
      store.setMissingMedia(ROOT, [
        makeCandidate('65:70:63', 'a.png'),
        makeCandidate('65:70:80:5', 'b.png'),
        makeCandidate('65:71:63', 'c.png')
      ])

      store.removeMissingMediaByPrefix(ROOT, '65:70:')

      expect(store.missingMediaCandidatesFor(ROOT)).toHaveLength(1)
      expect(store.missingMediaCandidatesFor(ROOT)![0].nodeId).toBe('65:71:63')
    })

    it('does not match siblings that share a numeric prefix (trailing colon)', () => {
      const store = useMissingMediaStore()
      store.setMissingMedia(ROOT, [
        makeCandidate('65:70:1', 'a.png'),
        makeCandidate('65:705:1', 'b.png'),
        makeCandidate('65:70', 'c.png')
      ])

      store.removeMissingMediaByPrefix(ROOT, '65:70:')

      expect(store.missingMediaCandidatesFor(ROOT)).toHaveLength(2)
      const remainingIds = store
        .missingMediaCandidatesFor(ROOT)!
        .map((m) => String(m.nodeId))
      expect(remainingIds).toContain('65:705:1')
      expect(remainingIds).toContain('65:70')
    })

    it('sets candidates to null when all are removed', () => {
      const store = useMissingMediaStore()
      store.setMissingMedia(ROOT, [
        makeCandidate('65:70:63', 'a.png'),
        makeCandidate('65:70:64', 'b.png')
      ])

      store.removeMissingMediaByPrefix(ROOT, '65:70:')

      expect(store.missingMediaCandidatesFor(ROOT)).toBeNull()
      expect(store.hasMissingMedia(ROOT)).toBe(false)
    })

    it('does nothing when no candidates match', () => {
      const store = useMissingMediaStore()
      store.setMissingMedia(ROOT, [makeCandidate('65:71:1', 'a.png')])

      store.removeMissingMediaByPrefix(ROOT, '65:70:')

      expect(store.missingMediaCandidatesFor(ROOT)).toHaveLength(1)
    })

    it('does nothing when candidates are null', () => {
      const store = useMissingMediaStore()
      store.removeMissingMediaByPrefix(ROOT, '65:70:')
      expect(store.missingMediaCandidatesFor(ROOT)).toBeNull()
    })

    it('preserves candidates with a nullish toNodeId(defensive)', () => {
      const store = useMissingMediaStore()
      const orphan = {
        nodeId: undefined as unknown as string,
        nodeType: 'LoadImage',
        widgetName: 'image',
        mediaType: 'image' as const,
        name: 'orphan.png',
        isMissing: true
      }
      store.setMissingMedia(ROOT, [makeCandidate('65:70:63', 'a.png'), orphan])

      store.removeMissingMediaByPrefix(ROOT, '65:70:')

      expect(store.missingMediaCandidatesFor(ROOT)).toHaveLength(1)
      expect(store.missingMediaCandidatesFor(ROOT)![0].name).toBe('orphan.png')
    })
  })

  describe('promoted host identity', () => {
    it('finds missing media by the promoted host widget identity', () => {
      const store = useMissingMediaStore()
      const hostExecutionId = createNodeExecutionId([65])
      store.setMissingMedia(ROOT, [
        {
          ...makeCandidate('65', 'host.png'),
          widgetName: 'outer_image'
        }
      ])

      expect(
        store.isWidgetMissingMedia(ROOT, hostExecutionId, 'outer_image')
      ).toBe(true)
      expect(store.isWidgetMissingMedia(ROOT, hostExecutionId, 'other')).toBe(
        false
      )
    })
  })

  describe('root graph isolation', () => {
    it('keeps candidates and verifications of each root graph separate', () => {
      const store = useMissingMediaStore()
      store.setMissingMedia(ROOT, [makeCandidate('1', 'photo.png')])
      store.setMissingMedia(OTHER_ROOT, [makeCandidate('1', 'other.png')])
      const otherVerification =
        store.createVerificationAbortController(OTHER_ROOT)

      store.createVerificationAbortController(ROOT)
      store.clearMissingMedia(ROOT)

      expect(store.missingMediaCandidatesFor(ROOT)).toBeNull()
      expect(store.missingMediaCandidatesFor(OTHER_ROOT)).toEqual([
        makeCandidate('1', 'other.png')
      ])
      expect(otherVerification.signal.aborted).toBe(false)
    })

    it('drops only the released root graph candidates and verification', () => {
      const store = useMissingMediaStore()
      store.setMissingMedia(ROOT, [makeCandidate('1', 'photo.png')])
      store.setMissingMedia(OTHER_ROOT, [makeCandidate('1', 'other.png')])
      const released = store.createVerificationAbortController(ROOT)
      const kept = store.createVerificationAbortController(OTHER_ROOT)

      releaseRootGraph(ROOT)

      expect(store.missingMediaCandidatesFor(ROOT)).toBeNull()
      expect(released.signal.aborted).toBe(true)
      expect(store.missingMediaCandidatesFor(OTHER_ROOT)).toHaveLength(1)
      expect(kept.signal.aborted).toBe(false)
    })
  })
})
