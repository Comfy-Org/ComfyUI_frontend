import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { describe, expect, it } from 'vitest'

import { useSettingStore } from '@/platform/settings/settingStore'
import { useTemplateInputDownloadStore } from '@/platform/workflow/templates/stores/templateInputDownloadStore'

import { useMissingMediaStore } from './missingMediaStore'
import type { MissingMediaCandidate } from './types'

const ROOT = toRootGraphId('11111111-1111-4111-8111-111111111111')

function makeCandidate(
  nodeId: string,
  name: string,
  mediaType: 'image' | 'video' | 'audio' = 'image',
): MissingMediaCandidate {
  return {
    nodeId,
    nodeType: 'LoadImage',
    widgetName: 'image',
    mediaType,
    name,
    isMissing: true,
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
      templateInputs: [{ templateId: 'template-a', assetId: 'asset-a' }],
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
      makeCandidate('2', 'clip.mp4', 'video'),
    ])
    const controller = store.restartVerification(ROOT)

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
      makeCandidate('2', 'clip.mp4', 'video'),
    ])

    expect(store.missingMediaNodeIds(ROOT).size).toBe(2)
    expect(store.missingMediaNodeIds(ROOT).has('1')).toBe(true)
    expect(store.missingMediaNodeIds(ROOT).has('2')).toBe(true)
  })

  describe('promoted host identity', () => {
    it('finds missing media by the promoted host widget identity', () => {
      const store = useMissingMediaStore()
      const hostExecutionId = createNodeExecutionId([65])
      store.setMissingMedia(ROOT, [
        {
          ...makeCandidate('65', 'host.png'),
          widgetName: 'outer_image',
        },
      ])

      expect(
        store.isWidgetMissingMedia(ROOT, hostExecutionId, 'outer_image'),
      ).toBe(true)
      expect(store.isWidgetMissingMedia(ROOT, hostExecutionId, 'other')).toBe(
        false,
      )
    })
  })
})
