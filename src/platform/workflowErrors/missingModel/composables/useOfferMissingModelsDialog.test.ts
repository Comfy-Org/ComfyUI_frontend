import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { RootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'

import { LGraph } from '@/lib/litegraph/src/litegraph'
import { useMissingModelDownloadStore } from '@/platform/workflowErrors/missingModel/missingModelDownloadStore'
import { useMissingModelStore } from '@/platform/workflowErrors/missingModel/missingModelStore'
import type { MissingModelGroup } from '@/platform/workflowErrors/missingModel/types'
import { useErrorOverlayStore } from '@/platform/workflowErrors/overlay/errorOverlayStore'
import { useDialogStore } from '@/stores/dialogStore'

const ROOT = toRootGraphId('0f1e2d3c-4b5a-4968-8776-655443322110')
const OTHER_ROOT = toRootGraphId('1f1e2d3c-4b5a-4968-8776-655443322110')

const overlay = vi.hoisted(() => ({
  isVisible: { value: false },
  downloadableMissingModelGroups: { value: [] as MissingModelGroup[] },
}))

const viewed = vi.hoisted(() => ({
  graph: { value: null as LGraph | null },
}))
const distribution = vi.hoisted(() => ({ isCloud: false }))
const warnings = vi.hoisted(() => ({ modelsVisible: true }))

vi.mock<unknown>(
  import('@/platform/workflowErrors/overlay/useErrorOverlayState'),
  () => ({ useErrorOverlayState: () => overlay }),
)
vi.mock(import('@/platform/workflow/management/viewedRootGraph'), () => ({
  viewedRootGraph: () => viewed.graph.value,
  viewedRootGraphId: () =>
    viewed.graph.value ? toRootGraphId(viewed.graph.value.id) : undefined,
  provideViewedRootGraph: () => () => {},
}))
vi.mock<unknown>(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return distribution.isCloud
  },
}))
vi.mock<unknown>(
  import('@/platform/settings/missingWarningVisibility'),
  () => ({
    isMissingWarningVisible: () => warnings.modelsVisible,
  }),
)
vi.mock<unknown>(
  import('@/platform/workflowErrors/missingModel/components/MissingModelsDialogContent.vue'),
  () => ({ default: {} }),
)

function groupOf(...names: string[]): MissingModelGroup[] {
  return [
    {
      directory: 'checkpoints',
      isAssetSupported: false,
      models: names.map((name) => ({
        name,
        representative: {
          name,
          nodeId: '1',
          nodeType: 'CheckpointLoaderSimple',
          widgetName: 'ckpt_name',
          isAssetSupported: false,
          isMissing: true,
          url: `https://huggingface.co/comfy/test/resolve/main/${name}`,
          directory: 'checkpoints',
        },
        referencingNodes: [{ nodeId: '1', widgetName: 'ckpt_name' }],
      })),
    },
  ]
}

function graphWithId(id: RootGraphId): LGraph {
  const graph = new LGraph()
  graph.id = id
  return graph
}

async function startOffering() {
  const { useOfferMissingModelsDialog } =
    await import('./useOfferMissingModelsDialog')
  effectScope().run(() => useOfferMissingModelsDialog())
}

async function surface(groups: MissingModelGroup[]) {
  overlay.downloadableMissingModelGroups.value = groups
  overlay.isVisible.value = true
  await nextTick()
}

async function hideOverlay() {
  overlay.isVisible.value = false
  await nextTick()
}

async function loadWorkflow(id: RootGraphId, groups: MissingModelGroup[]) {
  const scanning = ref(true)
  vi.mocked(useMissingModelStore().isScanningMissingModels).mockImplementation(
    () => scanning.value,
  )
  viewed.graph.value = graphWithId(id)
  await nextTick()
  const openWhileScanning = useDialogStore().isDialogOpen('missing-models')
  overlay.downloadableMissingModelGroups.value = groups
  scanning.value = false
  await nextTick()
  return { openWhileScanning }
}

function shownDialogs() {
  return vi
    .mocked(useDialogStore().showDialog)
    .mock.calls.filter(([options]) => options.key === 'missing-models')
}

function lastDialogProps() {
  return shownDialogs().at(-1)?.[0].props as {
    missingModelGroups: MissingModelGroup[]
    onClose: () => void
    onNotNow: () => void
  }
}

describe('useOfferMissingModelsDialog', () => {
  beforeEach(() => {
    vi.resetModules()
    viewed.graph = shallowRef(graphWithId(ROOT))
    overlay.isVisible = ref(false)
    overlay.downloadableMissingModelGroups = ref([])
    distribution.isCloud = false
    warnings.modelsVisible = true
  })

  it('opens the dialog in place of the overlay when a workflow needs models', async () => {
    await startOffering()
    const groups = groupOf('flux.safetensors')

    await surface(groups)

    expect(shownDialogs()).toHaveLength(1)
    expect(lastDialogProps().missingModelGroups).toEqual(groups)
    expect(
      useErrorOverlayStore().dismissErrorOverlay,
    ).toHaveBeenCalledExactlyOnceWith(ROOT)
  })

  it('leaves the overlay in charge after Not now, without reopening the dialog', async () => {
    await startOffering()
    await surface(groupOf('flux.safetensors'))

    lastDialogProps().onNotNow()
    await hideOverlay()
    await surface(groupOf('flux.safetensors'))

    expect(
      vi
        .mocked(useDialogStore().closeDialog)
        .mock.calls.filter(([options]) => options?.key === 'missing-models'),
    ).toHaveLength(1)
    expect(
      useErrorOverlayStore().showErrorOverlay,
    ).toHaveBeenCalledExactlyOnceWith(ROOT)
    expect(shownDialogs()).toHaveLength(1)
    expect(
      useErrorOverlayStore().dismissErrorOverlay,
    ).toHaveBeenCalledExactlyOnceWith(ROOT)
  })

  it('offers again when a workflow needs a model it has not offered', async () => {
    await startOffering()
    await surface(groupOf('flux.safetensors'))
    await hideOverlay()

    await surface(groupOf('flux.safetensors', 'vae.safetensors'))

    expect(shownDialogs()).toHaveLength(2)
  })

  it.for([
    {
      name: 'on Comfy Cloud',
      setup: () => {
        distribution.isCloud = true
      },
    },
    {
      name: 'with missing model warnings turned off',
      setup: () => {
        warnings.modelsVisible = false
      },
    },
  ])('keeps the overlay $name', async ({ setup }) => {
    setup()
    await startOffering()

    await surface(groupOf('flux.safetensors'))

    expect(shownDialogs()).toHaveLength(0)
    expect(useErrorOverlayStore().dismissErrorOverlay).not.toHaveBeenCalled()
  })

  it('keeps the overlay when nothing can be downloaded', async () => {
    await startOffering()

    await surface([])

    expect(shownDialogs()).toHaveLength(0)
  })

  it.for([
    { name: 'new models', names: ['vae.safetensors'] },
    { name: 'models already offered', names: ['flux.safetensors'] },
  ])(
    'replaces an open dialog when another workflow loads with $name',
    async ({ names }) => {
      await startOffering()
      await surface(groupOf('flux.safetensors'))
      await hideOverlay()

      const { openWhileScanning } = await loadWorkflow(
        OTHER_ROOT,
        groupOf(...names),
      )

      expect(openWhileScanning).toBe(false)
      expect(shownDialogs()).toHaveLength(2)
      expect(
        useDialogStore().dialogStack.map(
          ({ contentProps }) => contentProps.missingModelGroups,
        ),
      ).toEqual([groupOf(...names)])
      expect(
        useErrorOverlayStore().dismissErrorOverlay,
      ).toHaveBeenLastCalledWith(OTHER_ROOT)
    },
  )

  it('closes an open dialog without cancelling downloads when another workflow has nothing missing', async () => {
    await startOffering()
    await surface(groupOf('flux.safetensors'))
    await hideOverlay()

    await loadWorkflow(OTHER_ROOT, [])

    expect(useDialogStore().isDialogOpen('missing-models')).toBe(false)
    expect(shownDialogs()).toHaveLength(1)
    expect(useMissingModelDownloadStore().cancel).not.toHaveBeenCalled()
  })

  it('stays closed when another workflow loads after the dialog was closed', async () => {
    await startOffering()
    await surface(groupOf('flux.safetensors'))
    lastDialogProps().onClose()
    await hideOverlay()

    await loadWorkflow(OTHER_ROOT, groupOf('flux.safetensors'))

    expect(shownDialogs()).toHaveLength(1)
  })
})
