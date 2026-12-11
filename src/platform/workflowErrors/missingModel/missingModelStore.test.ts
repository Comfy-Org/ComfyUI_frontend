import { beforeEach, describe, expect, it, vi } from 'vitest'
import { watch } from 'vue'

import { st, t } from '@/i18n'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'

import type { MissingModelCandidate } from '@/platform/workflowErrors/missingModel/types'
import { useSettingStore } from '@/platform/settings/settingStore'

vi.mock(import('@/i18n'))

vi.mock(import('@/platform/distribution/types'), () => ({
  isCloud: false
}))

import { useMissingModelStore } from './missingModelStore'
import { useToast } from '@/components/ui/toast/toastStore'
import { app } from '@/scripts/app'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { releaseRootGraph } from '@/core/graph/rootGraphRelease'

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
  } = {}
): MissingModelCandidate {
  return {
    name,
    nodeId: opts.nodeId ?? '1',
    ...(opts.sourceExecutionId !== undefined && {
      sourceExecutionId: opts.sourceExecutionId
    }),
    nodeType: opts.nodeType ?? 'CheckpointLoaderSimple',
    widgetName: opts.widgetName ?? 'ckpt_name',
    isAssetSupported: opts.isAssetSupported ?? false,
    isMissing: true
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
        makeModelCandidate('model_b.safetensors', { nodeId: toNodeId('2') })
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
          surfaced: Promise.resolve()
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
          surfaced: Promise.resolve()
        })

      await store.refreshMissingModels({ reloadDefs: false })

      expect(refreshSpy).toHaveBeenCalledWith({
        silent: true,
        reloadDefs: false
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
              surfaced: Promise.resolve()
            })
        })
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
        })
      })

      await store.refreshMissingModels()
      expect(store.isRefreshingMissingModels).toBe(true)

      surface()
      await vi.waitFor(() =>
        expect(store.isRefreshingMissingModels).toBe(false)
      )
    })

    it('shows a toast when the refresh pipeline fails', async () => {
      const store = useMissingModelStore()
      vi.spyOn(app, 'refreshMissingModels').mockRejectedValue(
        new Error('object_info failed')
      )

      await store.refreshMissingModels()

      expect(useToast().error).toHaveBeenCalledWith('translated:g.error', {
        description: 'translated:rightSidePanel.missingModels.refreshFailed'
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
          widgetName: 'ckpt_name'
        }),
        makeModelCandidate('model_b.safetensors', {
          nodeId: toNodeId('1'),
          widgetName: 'vae_name'
        }),
        makeModelCandidate('model_a.safetensors', {
          nodeId: toNodeId('2'),
          widgetName: 'ckpt_name'
        })
      ])

      store.removeMissingModelByNameOnNodes(
        ROOT,
        'model_a.safetensors',
        new Set(['1'])
      )

      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(2)
      expect(store.missingModelCandidatesFor(ROOT)![0].name).toBe(
        'model_b.safetensors'
      )
      expect(store.missingModelCandidatesFor(ROOT)![1].name).toBe(
        'model_a.safetensors'
      )
      expect(String(store.missingModelCandidatesFor(ROOT)![1].nodeId)).toBe('2')
    })

    it('sets missingModelCandidates to null when all removed', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors', { nodeId: toNodeId('1') })
      ])

      store.removeMissingModelByNameOnNodes(
        ROOT,
        'model_a.safetensors',
        new Set(['1'])
      )

      expect(store.missingModelCandidatesFor(ROOT)).toBeNull()
    })
  })

  describe('clearMissingModels', () => {
    it('clears missingModelCandidates and interaction state', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors', { nodeId: toNodeId('1') })
      ])
      store.modelExpandState['test-key'] = true
      store.selectedLibraryModel['test-key'] = 'some-model'
      store.gatedRepoUrls[
        'https://huggingface.co/org/model/resolve/main/a.safetensors'
      ] = 'https://huggingface.co/org/model'
      expect(store.missingModelCandidatesFor(ROOT)).not.toBeNull()

      store.clearMissingModels(ROOT)

      expect(store.missingModelCandidatesFor(ROOT)).toBeNull()
      expect(store.hasMissingModels(ROOT)).toBe(false)
      expect(store.modelExpandState).toEqual({})
      expect(store.selectedLibraryModel).toEqual({})
      expect(store.gatedRepoUrls).toEqual({})
    })
  })

  describe('isWidgetMissingModel', () => {
    it('returns true when specific widget has missing model', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors', {
          nodeId: toNodeId('5'),
          widgetName: 'ckpt_name'
        })
      ])

      expect(store.isWidgetMissingModel(ROOT, '5', 'ckpt_name')).toBe(true)
    })

    it('returns false for different widget on same node', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors', {
          nodeId: toNodeId('5'),
          widgetName: 'ckpt_name'
        })
      ])

      expect(store.isWidgetMissingModel(ROOT, '5', 'lora_name')).toBe(false)
    })

    it('returns false when no models are missing', () => {
      const store = useMissingModelStore()
      expect(store.isWidgetMissingModel(ROOT, '1', 'ckpt_name')).toBe(false)
    })
  })

  describe('removeMissingModelByWidget', () => {
    it('removes the matching model entry by nodeId and widgetName', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors', {
          nodeId: toNodeId('5'),
          widgetName: 'ckpt_name'
        }),
        makeModelCandidate('model_b.safetensors', {
          nodeId: toNodeId('8'),
          widgetName: 'lora_name'
        })
      ])

      store.removeMissingModelByWidget(ROOT, '5', 'ckpt_name')

      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(1)
      expect(store.missingModelCandidatesFor(ROOT)![0].name).toBe(
        'model_b.safetensors'
      )
    })

    it('sets candidates to null when last entry is removed', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors', {
          nodeId: toNodeId('5'),
          widgetName: 'ckpt_name'
        })
      ])

      store.removeMissingModelByWidget(ROOT, '5', 'ckpt_name')

      expect(store.missingModelCandidatesFor(ROOT)).toBeNull()
      expect(store.hasMissingModels(ROOT)).toBe(false)
    })

    it('does nothing when no candidates exist', () => {
      const store = useMissingModelStore()
      store.removeMissingModelByWidget(ROOT, '5', 'ckpt_name')
      expect(store.missingModelCandidatesFor(ROOT)).toBeNull()
    })

    it('does nothing when nodeId or widgetName does not match', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors', {
          nodeId: toNodeId('5'),
          widgetName: 'ckpt_name'
        })
      ])

      store.removeMissingModelByWidget(ROOT, '5', 'lora_name')
      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(1)

      store.removeMissingModelByWidget(ROOT, '99', 'ckpt_name')
      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(1)
    })

    it('does not notify readers when nothing matches', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors', {
          nodeId: toNodeId('5'),
          widgetName: 'ckpt_name'
        })
      ])
      const onChange = vi.fn()
      const stop = watch(
        () => store.missingModelCandidatesFor(ROOT),
        onChange,
        {
          flush: 'sync'
        }
      )

      store.removeMissingModelByWidget(ROOT, '99', 'ckpt_name')
      store.removeMissingModelsByNodeId(ROOT, '99')
      store.removeMissingModelByNameOnNodes(
        ROOT,
        'model_a.safetensors',
        new Set(['99'])
      )
      stop()

      expect(onChange).not.toHaveBeenCalled()
    })
  })

  describe('addMissingModels', () => {
    it('appends to existing candidates', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors', { nodeId: toNodeId('1') })
      ])

      store.addMissingModels(ROOT, [
        makeModelCandidate('model_b.safetensors', { nodeId: toNodeId('2') })
      ])

      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(2)
      expect(store.missingModelCandidatesFor(ROOT)![0].name).toBe(
        'model_a.safetensors'
      )
      expect(store.missingModelCandidatesFor(ROOT)![1].name).toBe(
        'model_b.safetensors'
      )
    })

    it('works when store is empty (candidates are null)', () => {
      const store = useMissingModelStore()
      expect(store.missingModelCandidatesFor(ROOT)).toBeNull()

      store.addMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors', { nodeId: toNodeId('1') })
      ])

      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(1)
      expect(store.hasMissingModels(ROOT)).toBe(true)
    })

    it('does nothing when given empty array', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors', { nodeId: toNodeId('1') })
      ])

      store.addMissingModels(ROOT, [])

      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(1)
    })
  })

  describe('removeMissingModelsByNodeId', () => {
    it('removes all candidates matching the nodeId', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors', {
          nodeId: toNodeId('1'),
          widgetName: 'ckpt_name'
        }),
        makeModelCandidate('model_b.safetensors', {
          nodeId: toNodeId('1'),
          widgetName: 'vae_name'
        }),
        makeModelCandidate('model_c.safetensors', { nodeId: toNodeId('2') })
      ])

      store.removeMissingModelsByNodeId(ROOT, '1')

      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(1)
      expect(store.missingModelCandidatesFor(ROOT)![0].name).toBe(
        'model_c.safetensors'
      )
    })

    it('keeps candidates with non-matching nodeId', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors', { nodeId: toNodeId('1') }),
        makeModelCandidate('model_b.safetensors', { nodeId: toNodeId('2') })
      ])

      store.removeMissingModelsByNodeId(ROOT, '99')

      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(2)
    })

    it('sets candidates to null when all are removed', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('model_a.safetensors', { nodeId: toNodeId('1') }),
        makeModelCandidate('model_b.safetensors', { nodeId: toNodeId('1') })
      ])

      store.removeMissingModelsByNodeId(ROOT, '1')

      expect(store.missingModelCandidatesFor(ROOT)).toBeNull()
      expect(store.hasMissingModels(ROOT)).toBe(false)
    })

    it('does nothing when candidates are null', () => {
      const store = useMissingModelStore()
      store.removeMissingModelsByNodeId(ROOT, '1')
      expect(store.missingModelCandidatesFor(ROOT)).toBeNull()
    })
  })

  describe('removeMissingModelsByPrefix', () => {
    it('removes all candidates whose nodeId starts with the prefix', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('a.safetensors', { nodeId: toNodeId('65:70:63') }),
        makeModelCandidate('b.safetensors', { nodeId: toNodeId('65:70:64') }),
        makeModelCandidate('c.safetensors', { nodeId: toNodeId('65:80:5') })
      ])

      store.removeMissingModelsByPrefix(ROOT, '65:70:')

      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(1)
      expect(store.missingModelCandidatesFor(ROOT)![0].nodeId).toBe('65:80:5')
    })

    it('removes deeply nested interior nodes under the container', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('a.safetensors', { nodeId: toNodeId('65:70:63') }),
        makeModelCandidate('b.safetensors', { nodeId: toNodeId('65:70:80:5') }),
        makeModelCandidate('c.safetensors', { nodeId: toNodeId('65:71:63') })
      ])

      store.removeMissingModelsByPrefix(ROOT, '65:70:')

      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(1)
      expect(store.missingModelCandidatesFor(ROOT)![0].nodeId).toBe('65:71:63')
    })

    it('does not match siblings that share a numeric prefix (trailing colon)', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('a.safetensors', { nodeId: toNodeId('65:70:1') }),
        makeModelCandidate('b.safetensors', { nodeId: toNodeId('65:705:1') }),
        makeModelCandidate('c.safetensors', { nodeId: toNodeId('65:70') })
      ])

      store.removeMissingModelsByPrefix(ROOT, '65:70:')

      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(2)
      const remainingIds = store
        .missingModelCandidatesFor(ROOT)!
        .map((m) => String(m.nodeId))
      expect(remainingIds).toContain('65:705:1')
      expect(remainingIds).toContain('65:70')
    })

    it('sets candidates to null when all are removed', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('a.safetensors', { nodeId: toNodeId('65:70:63') }),
        makeModelCandidate('b.safetensors', { nodeId: toNodeId('65:70:64') })
      ])

      store.removeMissingModelsByPrefix(ROOT, '65:70:')

      expect(store.missingModelCandidatesFor(ROOT)).toBeNull()
      expect(store.hasMissingModels(ROOT)).toBe(false)
    })

    it('does nothing when no candidates match', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('a.safetensors', { nodeId: toNodeId('65:71:1') })
      ])

      store.removeMissingModelsByPrefix(ROOT, '65:70:')

      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(1)
    })

    it('does nothing when candidates are null', () => {
      const store = useMissingModelStore()
      store.removeMissingModelsByPrefix(ROOT, '65:70:')
      expect(store.missingModelCandidatesFor(ROOT)).toBeNull()
    })

    it('preserves workflow-level candidates without a nodeId', () => {
      const store = useMissingModelStore()
      const workflowLevel: MissingModelCandidate = {
        name: 'workflow-level.safetensors',
        nodeType: 'CheckpointLoaderSimple',
        widgetName: 'ckpt_name',
        isAssetSupported: false,
        isMissing: true
      }
      store.setMissingModels(ROOT, [
        makeModelCandidate('a.safetensors', { nodeId: toNodeId('65:70:63') }),
        workflowLevel
      ])

      store.removeMissingModelsByPrefix(ROOT, '65:70:')

      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(1)
      expect(store.missingModelCandidatesFor(ROOT)![0].name).toBe(
        'workflow-level.safetensors'
      )
    })

    it('clears interaction state for removed names not used elsewhere', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('shared.safetensors', {
          nodeId: toNodeId('65:70:63')
        }),
        makeModelCandidate('shared.safetensors', {
          nodeId: toNodeId('65:80:5')
        }),
        makeModelCandidate('only-interior.safetensors', {
          nodeId: toNodeId('65:70:64')
        })
      ])
      store.selectedLibraryModel['shared.safetensors'] = 'shared-replacement'
      store.selectedLibraryModel['only-interior.safetensors'] =
        'interior-replacement'

      store.removeMissingModelsByPrefix(ROOT, '65:70:')

      expect(
        store.selectedLibraryModel['only-interior.safetensors'],
        'a fully removed name loses its interaction state'
      ).toBeUndefined()
      expect(
        store.selectedLibraryModel['shared.safetensors'],
        'a name still referenced by 65:80:5 keeps its interaction state'
      ).toBe('shared-replacement')
    })
  })

  describe('removeMissingModelsBySourceScope', () => {
    it('removes host-keyed candidates whose source path is in the scope', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('a.safetensors', {
          nodeId: '65',
          sourceExecutionId: createNodeExecutionId([65, 77, 42])
        }),
        makeModelCandidate('b.safetensors', {
          nodeId: '80',
          sourceExecutionId: createNodeExecutionId([80, 77, 42])
        })
      ])

      store.removeMissingModelsBySourceScope(ROOT, '65:77')

      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(1)
      expect(store.missingModelCandidatesFor(ROOT)![0].name).toBe(
        'b.safetensors'
      )
    })

    it('does not remove candidates by host nodeId alone', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [
        makeModelCandidate('a.safetensors', { nodeId: '65' })
      ])

      store.removeMissingModelsBySourceScope(ROOT, '65')

      expect(store.missingModelCandidatesFor(ROOT)).toHaveLength(1)
    })
  })

  describe('root graph isolation', () => {
    it('keeps candidates and verifications of each root graph separate', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [makeModelCandidate('a.safetensors')])
      store.setMissingModels(OTHER_ROOT, [makeModelCandidate('b.safetensors')])
      const otherVerification =
        store.createVerificationAbortController(OTHER_ROOT)

      store.createVerificationAbortController(ROOT)
      store.removeMissingModelsByNodeId(ROOT, '1')

      expect(store.missingModelCandidatesFor(ROOT)).toBeNull()
      expect(store.missingModelCandidatesFor(OTHER_ROOT)).toEqual([
        makeModelCandidate('b.safetensors')
      ])
      expect(store.hasMissingModels(OTHER_ROOT)).toBe(true)
      expect(otherVerification.signal.aborted).toBe(false)
    })

    it('drops only the released root graph candidates and verification', () => {
      const store = useMissingModelStore()
      store.setMissingModels(ROOT, [makeModelCandidate('a.safetensors')])
      store.setMissingModels(OTHER_ROOT, [makeModelCandidate('b.safetensors')])
      const released = store.createVerificationAbortController(ROOT)
      const kept = store.createVerificationAbortController(OTHER_ROOT)

      releaseRootGraph(ROOT)

      expect(store.missingModelCandidatesFor(ROOT)).toBeNull()
      expect(released.signal.aborted).toBe(true)
      expect(store.missingModelCandidatesFor(OTHER_ROOT)).toHaveLength(1)
      expect(kept.signal.aborted).toBe(false)
    })
  })
})
