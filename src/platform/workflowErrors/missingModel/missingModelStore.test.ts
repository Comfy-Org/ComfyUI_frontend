import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { beforeEach, describe, expect, it, vi } from 'vitest'

import { st, t } from '@/i18n'
import { useSettingStore } from '@/platform/settings/settingStore'
import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'

vi.mock(import('@/i18n'))

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: false,
}))

import { toNodeId } from '@comfyorg/graph-model/nodeId'

import { useToast } from '@/components/ui/toast/toastStore'
import { app } from '@/scripts/app'

import { useMissingModelStore } from './missingModelStore'

const ROOT = toRootGraphId('11111111-1111-4111-8111-111111111111')
const OTHER_ROOT = toRootGraphId('22222222-2222-4222-8222-222222222222')

function makeModelCandidate(
  name: string,
  opts: {
    nodeId?: string | number
    sourceExecutionId?: NodeExecutionId
    nodeType?: string
    widgetName?: string
    isAssetSupported?: boolean
  } = {},
): MissingModelCandidate {
  return {
    name,
    nodeId: opts.nodeId ?? '1',
    ...(opts.sourceExecutionId !== undefined && {
      sourceExecutionId: opts.sourceExecutionId,
    }),
    nodeType: opts.nodeType ?? 'CheckpointLoaderSimple',
    widgetName: opts.widgetName ?? 'ckpt_name',
    isAssetSupported: opts.isAssetSupported ?? false,
    isMissing: true,
  }
}

beforeEach(() => {
  vi.mocked(t).mockImplementation((key: unknown) => `translated:${String(key)}`)
  vi.mocked(st).mockImplementation((_key, fallback) => fallback)
})

describe('missingModelStore', () => {
  describe('setMissingModels', () => {
    it('sets missingModelCandidates with provided models', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [makeModelCandidate('model_a.safetensors')])

      expect(store.missingModelCandidatesFor(ROOT)).not.toBeNull()
      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(1)
      expect(store.hasMissingModels(ROOT)).toBe(true)
    })

    it('hides derived state while the missing models warning is off', () => {
      const settingStore = useSettingStore()
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [makeModelCandidate('model_a.safetensors')])
      expect(store.hasMissingModels(ROOT)).toBe(true)

      settingStore.settingValues['Comfy.ErrorSystem.ShowMissingModels'] = false

      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(1)
      expect(store.visibleMissingModelCandidatesFor(ROOT)).toBeNull()
      expect(store.hasMissingModels(ROOT)).toBe(false)
      expect(store.missingModelCount(ROOT)).toBe(0)
      expect(store.missingModelNodeIds(ROOT).size).toBe(0)

      settingStore.settingValues['Comfy.ErrorSystem.ShowMissingModels'] = true

      expect(store.hasMissingModels(ROOT)).toBe(true)
    })

    it('clears missingModelCandidates when given empty array', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [makeModelCandidate('model_a.safetensors')])
      expect(store.missingModelCandidatesFor(ROOT)).not.toBeNull()

      store.setMissingModels(ROOT, [])
      expect(store.missingModelCandidatesFor(ROOT)).toBeNull()
      expect(store.hasMissingModels(ROOT)).toBe(false)
    })

    it('includes model count in missingModelCount', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors'),
        makeModelCandidate('model_b.safetensors', { nodeId: toNodeId('2') }),
      ])

      expect(store.missingModelCount(ROOT)).toBe(2)
    })
  })

  describe('refreshMissingModels', () => {
    it('delegates to the app missing model refresh pipeline', async () => {
      const store = useMissingModelStore()
      const refreshSpy = vi
        .spyOn(app, 'refreshMissingModels')
        .mockResolvedValue({
          missingModels: [],
          confirmedCandidates: [],
          surfaced: Promise.resolve(),
        })

      await store.refreshMissingModels()

      expect(refreshSpy).toHaveBeenCalledWith({ silent: true })
      expect(store.isRefreshingMissingModels).toBe(false)
    })

    it('forwards the node definition reload option to the app', async () => {
      const store = useMissingModelStore()
      const refreshSpy = vi
        .spyOn(app, 'refreshMissingModels')
        .mockResolvedValue({
          missingModels: [],
          confirmedCandidates: [],
          surfaced: Promise.resolve(),
        })

      await store.refreshMissingModels({ reloadDefs: false })

      expect(refreshSpy).toHaveBeenCalledWith({
        silent: true,
        reloadDefs: false,
      })
      expect(store.isRefreshingMissingModels).toBe(false)
    })

    it('ignores overlapping refresh requests', async () => {
      const store = useMissingModelStore()
      let resolveRefresh: () => void = () => {}
      const refreshSpy = vi.spyOn(app, 'refreshMissingModels').mockReturnValue(
        new Promise((resolve) => {
          resolveRefresh = () =>
            resolve({
              missingModels: [],
              confirmedCandidates: [],
              surfaced: Promise.resolve(),
            })
        }),
      )

      const firstRefresh = store.refreshMissingModels()
      const secondRefresh = store.refreshMissingModels()
      resolveRefresh()
      await Promise.all([firstRefresh, secondRefresh])

      expect(refreshSpy).toHaveBeenCalledTimes(1)
      expect(store.isRefreshingMissingModels).toBe(false)
    })

    it('returns once the scan starts and stays refreshing until the verified candidates reach the store', async () => {
      const store = useMissingModelStore()
      let surface: () => void = () => undefined
      vi.spyOn(app, 'refreshMissingModels').mockResolvedValue({
        missingModels: [],
        confirmedCandidates: [],
        surfaced: new Promise((resolve) => {
          surface = resolve
        }),
      })

      await store.refreshMissingModels()
      expect(store.isRefreshingMissingModels).toBe(true)

      surface()
      await vi.waitFor(() =>
        expect(store.isRefreshingMissingModels).toBe(false),
      )
    })

    it('shows a toast when the refresh pipeline fails', async () => {
      const store = useMissingModelStore()
      vi.spyOn(app, 'refreshMissingModels').mockRejectedValue(
        new Error('object_info failed'),
      )

      await store.refreshMissingModels()

      expect(useToast().error).toHaveBeenCalledWith('translated:g.error', {
        description: 'translated:rightSidePanel.missingModels.refreshFailed',
      })
      expect(store.isRefreshingMissingModels).toBe(false)
    })

    it('does not show a toast when the refresh is aborted', async () => {
      const store = useMissingModelStore()
      const abortError = new DOMException('Refresh aborted', 'AbortError')
      vi.spyOn(app, 'refreshMissingModels').mockRejectedValue(abortError)

      await store.refreshMissingModels()

      expect(useToast().toasts).toEqual([])
      expect(store.isRefreshingMissingModels).toBe(false)
    })
  })

  describe('removeMissingModelByNameOnNodes', () => {
    it('removes only the named model from specified nodes', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors', {
          nodeId: toNodeId('1'),
          widgetName: 'ckpt_name',
        }),
        makeModelCandidate('model_b.safetensors', {
          nodeId: toNodeId('1'),
          widgetName: 'vae_name',
        }),
        makeModelCandidate('model_a.safetensors', {
          nodeId: toNodeId('2'),
          widgetName: 'ckpt_name',
        }),
      ])

      store.removeMissingModelByNameOnNodes(
        ROOT,
        'model_a.safetensors',
        new Set(['1']),
      )

      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(2)
      expect(store.missingModelCandidatesFor(ROOT)![0].name).toBe(
        'model_b.safetensors',
      )
      expect(store.missingModelCandidatesFor(ROOT)![1].name).toBe(
        'model_a.safetensors',
      )
      expect(String(store.missingModelCandidatesFor(ROOT)![1].nodeId)).toBe('2')
    })

    it('sets missingModelCandidates to null when all removed', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors', { nodeId: toNodeId('1') }),
      ])

      store.removeMissingModelByNameOnNodes(
        ROOT,
        'model_a.safetensors',
        new Set(['1']),
      )

      expect(store.missingModelCandidatesFor(ROOT)).toBeNull()
    })
  })

  describe('clearMissingModels', () => {
    it('keeps interaction state another root graph still lists', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [makeModelCandidate('shared.safetensors')])
      store.setMissingModels(OTHER_ROOT, [
        makeModelCandidate('shared.safetensors'),
      ])
      store.importTaskIds['shared.safetensors'] = 'task-a'
      store.selectedLibraryModel['shared.safetensors'] = 'replacement'
      store.setFileSize('https://example.com/shared.safetensors', 42)

      store.clearMissingModels(OTHER_ROOT)
      store.removeMissingModelsByNodeId(OTHER_ROOT, '1')

      expect(store.missingModelCandidatesFor(OTHER_ROOT)).toBeNull()
      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(1)
      expect(store.importTaskIds['shared.safetensors']).toBe('task-a')
      expect(store.selectedLibraryModel['shared.safetensors']).toBe(
        'replacement',
      )
      expect(store.fileSizes['https://example.com/shared.safetensors']).toBe(42)
    })

    it('drops interaction state once no root graph lists the model', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [makeModelCandidate('shared.safetensors')])
      store.setMissingModels(OTHER_ROOT, [
        makeModelCandidate('shared.safetensors'),
      ])
      store.importTaskIds['shared.safetensors'] = 'task-a'

      store.removeMissingModelsByNodeId(OTHER_ROOT, '1')
      store.removeMissingModelsByNodeId(ROOT, '1')

      expect(store.importTaskIds['shared.safetensors']).toBeUndefined()
    })

    it('drops interaction state when it clears the last root graph listing the model', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [makeModelCandidate('only.safetensors')])
      store.importTaskIds['only.safetensors'] = 'task-a'
      store.selectedLibraryModel['only.safetensors'] = 'replacement'
      store.modelExpandState['only.safetensors'] = true

      store.clearMissingModels(ROOT)

      expect([
        store.importTaskIds['only.safetensors'],
        store.selectedLibraryModel['only.safetensors'],
        store.modelExpandState['only.safetensors'],
      ]).toEqual([undefined, undefined, undefined])
    })
  })

  describe('isWidgetMissingModel', () => {
    it('returns true when specific widget has missing model', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors', {
          nodeId: toNodeId('5'),
          widgetName: 'ckpt_name',
        }),
      ])

      expect(store.isWidgetMissingModel(ROOT, '5', 'ckpt_name')).toBe(true)
    })

    it('returns false for different widget on same node', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors', {
          nodeId: toNodeId('5'),
          widgetName: 'ckpt_name',
        }),
      ])

      expect(store.isWidgetMissingModel(ROOT, '5', 'lora_name')).toBe(false)
    })

    it('returns false when no models are missing', () => {
      const store = useMissingModelStore()
      expect(store.isWidgetMissingModel(ROOT, '1', 'ckpt_name')).toBe(false)
    })
  })

  describe('removeMissingModelsBySourceScope', () => {
    it('removes host-keyed candidates whose source path is in the scope', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('a.safetensors', {
          nodeId: '65',
          sourceExecutionId: createNodeExecutionId([65, 77, 42]),
        }),
        makeModelCandidate('b.safetensors', {
          nodeId: '80',
          sourceExecutionId: createNodeExecutionId([80, 77, 42]),
        }),
      ])

      store.removeMissingModelsBySourceScope(ROOT, '65:77')

      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(1)
      expect(store.missingModelCandidatesFor(ROOT)![0].name).toBe(
        'b.safetensors',
      )
    })

    it('does not remove candidates by host nodeId alone', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('a.safetensors', { nodeId: '65' }),
      ])

      store.removeMissingModelsBySourceScope(ROOT, '65')

      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(1)
    })
  })

  describe('root graph isolation', () => {
    it('keeps candidates of other root graphs when one is cleared', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [makeModelCandidate('a.safetensors')])
      store.setMissingModels(OTHER_ROOT, [makeModelCandidate('b.safetensors')])
      const otherVerification = store.restartVerification(OTHER_ROOT)

      store.restartVerification(ROOT)
      store.clearMissingModels(ROOT)

      expect(store.missingModelCandidatesFor(ROOT)).toBeNull()
      expect(store.missingModelCandidatesFor(OTHER_ROOT)).toEqual([
        makeModelCandidate('b.safetensors'),
      ])
      expect(store.hasMissingModels(OTHER_ROOT)).toBe(true)
      expect(otherVerification.signal.aborted).toBe(false)
    })

    it('reports scanning only for the root graph whose verification is running', () => {
      const store = useMissingModelStore()
      const first = store.restartVerification(ROOT)
      const second = store.restartVerification(OTHER_ROOT)

      store.endVerification(OTHER_ROOT, second)

      expect(store.isScanningMissingModels(ROOT)).toBe(true)
      expect(store.isScanningMissingModels(OTHER_ROOT)).toBe(false)

      store.endVerification(ROOT, first)

      expect(store.isScanningMissingModels(ROOT)).toBe(false)
    })
  })
})
