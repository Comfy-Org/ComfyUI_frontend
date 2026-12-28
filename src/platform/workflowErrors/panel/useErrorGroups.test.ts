import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import type { Positionable } from '@comfyorg/graph-model/interfaces'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { NodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import { createNodeExecutionId } from '@comfyorg/graph-model/nodeIdentification'
import type { Subgraph } from '@comfyorg/litegraph/litegraph'
import { LGraph, LGraphNode, SubgraphNode } from '@comfyorg/litegraph/litegraph'
import {
  createBoundaryLinkedSubgraph,
  createTestSubgraph,
  createTestSubgraphNode,
} from '@comfyorg/litegraph/subgraph/__fixtures__/subgraphHelpers'
import {
  getExecutionIdByNode,
  getNodeByExecutionId,
} from '@comfyorg/litegraph/utils/graphTraversalUtil'
import { render, screen } from '@testing-library/vue'
import { fromAny } from '@total-typescript/shoehorn'
import { getActivePinia } from 'pinia'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { defineComponent, nextTick, ref } from 'vue'
import { createI18n } from 'vue-i18n'

import { useSettingStore } from '@/platform/settings/settingStore'
import type { MissingMediaCandidate } from '@/platform/workflowErrors/missingMedia/types'
import { useDeprecatedNodesStore } from '@/platform/workflowErrors/nodeReplacement/deprecatedNodesStore'
import '@/scripts/changeTracker'
import { useMissingNodesErrorStore } from '@/platform/workflowErrors/nodeReplacement/missingNodesErrorStore'
import type { MissingNodeType } from '@/platform/workflowErrors/nodeReplacement/types'
import { useErrorOverlayState } from '@/platform/workflowErrors/overlay/useErrorOverlayState'
import { useDeploymentPickStore } from '@/platform/workspace/stores/deploymentPickStore'
import { app } from '@/scripts/app'
import type { useComfyRegistryService } from '@/services/comfyRegistryService'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import {
  nodeError,
  runtimeError,
  validationError,
} from '@/utils/__tests__/nodeErrorHelpers'
import { showGraphOnCanvas } from '@/utils/__tests__/viewedRootGraphTestUtils'
import { normalizePromptError } from '@/utils/executionErrorUtil'
import { resolveNodeDisplayName } from '@/utils/nodeTitleUtil'

import { createUnnormalisableModelErrorFixture } from './__tests__/absorptionFixtures'
import { useErrorClassification } from './useErrorClassification'
import { useErrorGroups } from './useErrorGroups'

vi.mock(import('@/services/comfyRegistryService'), () => ({
  useComfyRegistryService: () =>
    fromAny<ReturnType<typeof useComfyRegistryService>, unknown>({
      inferPackFromNodeName: vi.fn(async () => null),
      listAllPacks: vi.fn(async () => ({ nodes: [] })),
      getPackById: vi.fn(),
    }),
}))

vi.mock(import('@/scripts/app'))

vi.mock(import('@comfyorg/litegraph/utils/graphTraversalUtil'), { spy: true })

const mockIsCloud = vi.hoisted(() => ({ value: false }))
const unknownValidationMessage = vi.hoisted(
  () => 'A node returned a validation error ComfyUI does not recognize.',
)
vi.mock(import('@/platform/distribution/types'), () => ({
  get isCloud() {
    return mockIsCloud.value
  },
}))

vi.mock<unknown>(import('@/i18n'), () => {
  const messages: Record<string, string> = {
    'deploymentSwitcher.deployment': '{build} v{version}',
    'errorCatalog.validationErrors.required_input_missing.title':
      'Missing connection',
    'errorCatalog.validationErrors.required_input_missing.message':
      'Required input slots have no connection feeding them.',
    'errorCatalog.validationErrors.required_input_missing.details':
      '{nodeName} is missing a required input: {inputName}',
    'errorCatalog.validationErrors.required_input_missing.itemLabel':
      '{nodeName} - {inputName}',
    'errorCatalog.validationErrors.required_input_missing.toastTitle':
      'Required input missing',
    'errorCatalog.validationErrors.required_input_missing.toastMessage':
      '{nodeName} is missing a required input: {inputName}',
    'errorCatalog.validationErrors.unknown_validation_error.title':
      'Validation failed',
    'errorCatalog.validationErrors.unknown_validation_error.message':
      unknownValidationMessage,
    'errorCatalog.validationErrors.unknown_validation_error.detailsWithRawDetails':
      '{nodeName} returned an unrecognized validation error ({errorType}): {rawDetails}',
    'errorCatalog.validationErrors.unknown_validation_error.itemLabel':
      '{nodeName}',
    'errorCatalog.validationErrors.unknown_validation_error.toastTitle':
      'Validation failed',
    'errorCatalog.validationErrors.unknown_validation_error.toastMessage':
      '{nodeName} returned an unrecognized validation error.',
    'errorCatalog.promptErrors.prompt_no_outputs.title':
      'Prompt has no outputs',
    'errorCatalog.promptErrors.prompt_no_outputs.desc':
      'The workflow does not contain any output nodes (e.g. Save Image, Preview Image) to produce a result.',
    'errorCatalog.promptErrors.missing_node_type.title': 'Missing node type',
    'errorCatalog.promptErrors.missing_node_type.desc':
      'A node type is missing or unavailable.',
    'errorCatalog.promptErrors.apply_failed.title': 'Agent edit failed',
    'errorCatalog.promptErrors.apply_failed.desc':
      'An agent edit could not be applied to the workflow document.',
    'errorCatalog.runtimeErrors.execution_failed.title': 'Execution failed',
    'errorCatalog.runtimeErrors.execution_failed.message':
      'Node threw an error during execution.',
    'errorCatalog.runtimeErrors.execution_failed.itemLabel': '{nodeName}',
    'errorCatalog.runtimeErrors.execution_failed.toastTitle':
      '{nodeName} failed',
    'errorCatalog.runtimeErrors.execution_failed.toastMessage':
      'This node threw an error during execution. Check its inputs or try a different configuration.',
    'errorCatalog.runtimeErrors.out_of_memory.title': 'Generation failed',
    'errorCatalog.runtimeErrors.out_of_memory.message':
      'Not enough GPU memory. Try reducing image resolution or batch size and run again.',
    'errorCatalog.runtimeErrors.out_of_memory.itemLabel': '{nodeName}',
    'errorCatalog.runtimeErrors.out_of_memory.toastTitle': 'Generation failed',
    'errorCatalog.runtimeErrors.out_of_memory.toastMessage':
      'Not enough GPU memory. Try reducing image resolution or batch size and run again.',
  }

  const interpolate = (
    message: string,
    params?: Record<string, string | number>,
  ) =>
    message.replace(/\{(\w+)\}/g, (match, paramName) =>
      params?.[paramName] === undefined ? match : String(params[paramName]),
    )

  return {
    te: vi.fn((key: string) => key in messages),
    st: vi.fn((key: string, fallback: string) => messages[key] ?? fallback),
    t: vi.fn((key: string, params?: Record<string, string | number>) => {
      if (key === 'errorOverlay.missingModels') {
        const count = Number(params?.count ?? 0)
        return `${count} required ${count === 1 ? 'model is' : 'models are'} missing`
      }

      return interpolate(messages[key] ?? key, params)
    }),
  }
})

vi.mock(import('@/utils/nodeTitleUtil'), () => ({
  resolveNodeDisplayName: vi.fn(() => ''),
}))

vi.mock<unknown>(
  import('@/platform/workflowErrors/missingModel/composables/useMissingModelInteractions'),
  () => ({
    clearMissingModelState: vi.fn(),
  }),
)

function makeMissingNodeType(
  type: string,
  opts: {
    nodeId?: string
    isReplaceable?: boolean
    cnrId?: string
    replacement?: { new_node_id: string }
  } = {},
): MissingNodeType {
  return {
    type,
    nodeId: opts.nodeId ?? '1',
    isReplaceable: opts.isReplaceable ?? false,
    cnrId: opts.cnrId,
    replacement: opts.replacement
      ? {
          old_node_id: type,
          new_node_id: opts.replacement.new_node_id,
          old_widget_ids: null,
          input_mapping: null,
          output_mapping: null,
        }
      : undefined,
  }
}

function makeModel(
  name: string,
  opts: {
    nodeId?: string | number
    widgetName?: string
    directory?: string
    isAssetSupported?: boolean
  } = {},
) {
  return {
    name,
    nodeId: opts.nodeId ?? '1',
    nodeType: 'CheckpointLoaderSimple',
    widgetName: opts.widgetName ?? 'ckpt_name',
    isAssetSupported: opts.isAssetSupported ?? false,
    isMissing: true as const,
    directory: opts.directory,
  }
}

function makeMedia(
  name: string,
  opts: {
    nodeId: string | number
    nodeType?: string
    widgetName?: string
  },
): MissingMediaCandidate {
  return {
    name,
    nodeId: opts.nodeId,
    nodeType: opts.nodeType ?? 'LoadImage',
    widgetName: opts.widgetName ?? 'image',
    mediaType: 'image',
    isMissing: true,
  }
}

const ROOT = toRootGraphId('d1e2f3a4-b5c6-4d7e-8f90-a1b2c3d4e5f6')

const selectedItems = ref<Positionable[]>([])

function createErrorGroups() {
  const store = useExecutionErrorStore()
  const searchQuery = ref('')
  const groups = useErrorGroups(searchQuery, selectedItems)
  return { store, searchQuery, groups }
}

function addNode(id: number, graph: LGraph | Subgraph = app.rootGraph) {
  const node = new LGraphNode(`Node ${id}`)
  node.id = toNodeId(id)
  graph.add(node)
  return node
}

function addSubgraphHost(hostId: number) {
  const subgraph = createTestSubgraph({ rootGraph: app.rootGraph })
  app.rootGraph.subgraphs.set(subgraph.id, subgraph)
  const host = createTestSubgraphNode(subgraph, { id: hostId })
  app.rootGraph.add(host)
  return { host, subgraph }
}

describe('useErrorGroups', () => {
  beforeEach(() => {
    app.rootGraph.id = ROOT
    showGraphOnCanvas(app.rootGraph)
    selectedItems.value = []
    mockIsCloud.value = false
    return () => app.rootGraph.clear()
  })

  describe('missingPackGroups', () => {
    it('returns empty array when no missing nodes', () => {
      const { groups } = createErrorGroups()
      expect(groups.missingPackGroups.value).toEqual([])
    })

    it('groups non-replaceable nodes by cnrId', async () => {
      const { groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('NodeA', { cnrId: 'pack-1' }),
        makeMissingNodeType('NodeB', { cnrId: 'pack-1', nodeId: '2' }),
        makeMissingNodeType('NodeC', { cnrId: 'pack-2', nodeId: '3' }),
      ])
      await nextTick()

      expect(groups.missingPackGroups.value).toHaveLength(2)
      const pack1 = groups.missingPackGroups.value.find(
        (g) => g.packId === 'pack-1',
      )
      expect(pack1?.nodeTypes).toHaveLength(2)
      const pack2 = groups.missingPackGroups.value.find(
        (g) => g.packId === 'pack-2',
      )
      expect(pack2?.nodeTypes).toHaveLength(1)
    })

    it('excludes replaceable nodes from missingPackGroups', async () => {
      const { groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('OldNode', {
          isReplaceable: true,
          replacement: { new_node_id: 'NewNode' },
        }),
        makeMissingNodeType('MissingNode', {
          nodeId: '2',
          cnrId: 'some-pack',
        }),
      ])
      await nextTick()

      expect(groups.missingPackGroups.value).toHaveLength(1)
      expect(groups.missingPackGroups.value[0].packId).toBe('some-pack')
    })

    it('groups nodes without cnrId under null packId', async () => {
      const { groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('UnknownNode', { nodeId: '1' }),
        makeMissingNodeType('AnotherUnknown', { nodeId: '2' }),
      ])
      await nextTick()

      expect(groups.missingPackGroups.value).toHaveLength(1)
      expect(groups.missingPackGroups.value[0].packId).toBeNull()
      expect(groups.missingPackGroups.value[0].nodeTypes).toHaveLength(2)
    })

    it('sorts groups alphabetically with null packId last', async () => {
      const { groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('NodeA', { cnrId: 'zebra-pack' }),
        makeMissingNodeType('NodeB', { nodeId: '2' }),
        makeMissingNodeType('NodeC', { cnrId: 'alpha-pack', nodeId: '3' }),
      ])
      await nextTick()

      const packIds = groups.missingPackGroups.value.map((g) => g.packId)
      expect(packIds).toEqual(['alpha-pack', 'zebra-pack', null])
    })

    it('sorts nodeTypes within each group alphabetically by type then nodeId', async () => {
      const { groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('NodeB', { cnrId: 'pack-1', nodeId: '2' }),
        makeMissingNodeType('NodeA', { cnrId: 'pack-1', nodeId: '3' }),
        makeMissingNodeType('NodeA', { cnrId: 'pack-1', nodeId: '1' }),
      ])
      await nextTick()

      const group = groups.missingPackGroups.value[0]
      const types = group.nodeTypes.map((n) =>
        typeof n === 'string' ? n : `${n.type}:${n.nodeId}`,
      )
      expect(types).toEqual(['NodeA:1', 'NodeA:3', 'NodeB:2'])
    })

    it('handles string nodeType entries', async () => {
      const { groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        fromAny<MissingNodeType, unknown>('StringGroupNode'),
      ])
      await nextTick()

      expect(groups.missingPackGroups.value).toHaveLength(1)
      expect(groups.missingPackGroups.value[0].packId).toBeNull()
    })
  })

  describe('allErrorGroups', () => {
    it('returns empty array when no errors', () => {
      const { groups } = createErrorGroups()
      expect(groups.allErrorGroups.value).toEqual([])
    })

    it('includes missing_node group when missing nodes exist', async () => {
      const { groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('NodeA', { cnrId: 'pack-1' }),
      ])
      await nextTick()

      const missingGroup = groups.allErrorGroups.value.find(
        (g) => g.type === 'missing_node',
      )
      expect(missingGroup).toBeDefined()
      expect(missingGroup?.groupKey).toBe('missing_node')
      expect(missingGroup?.displayTitle).toBe('Missing Node Packs')
      expect(missingGroup?.displayMessage).toBe(
        'Install missing packs to use this workflow.',
      )
    })

    it('uses Cloud copy for missing_node group in Cloud', async () => {
      mockIsCloud.value = true
      const { groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('NodeA', { cnrId: 'pack-1' }),
      ])
      await nextTick()

      const missingGroup = groups.allErrorGroups.value.find(
        (g) => g.type === 'missing_node',
      )
      expect(missingGroup?.displayMessage).toBe(
        "Required custom nodes aren't supported on Cloud. Replace them with supported nodes.",
      )
    })

    it('names the Build this page booted on in the missing_node copy', async () => {
      mockIsCloud.value = true
      useDeploymentPickStore().$patch({
        bootDeployment: {
          deployment_id: 'dep-2',
          release_id: 'r-2',
          build_name: 'Studio Build',
          release_version: 2,
          status: 'ready',
          created_at: '2026-10-01T00:00:00Z',
        },
      })
      const { groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('NodeA', { cnrId: 'pack-1' }),
      ])
      await nextTick()

      const missingGroup = groups.allErrorGroups.value.find(
        (g) => g.type === 'missing_node',
      )
      expect(missingGroup?.displayMessage).toBe(
        "These nodes aren't on Studio Build. Add their packs to it, or replace them.",
      )
    })

    it('includes swap_nodes group when replaceable nodes exist', async () => {
      const { groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('OldNode', {
          isReplaceable: true,
          replacement: { new_node_id: 'NewNode' },
        }),
      ])
      await nextTick()

      const swapGroup = groups.allErrorGroups.value.find(
        (g) => g.type === 'swap_nodes',
      )
      expect(swapGroup).toBeDefined()
    })

    it('includes both swap_nodes and missing_node when both exist', async () => {
      const { groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('OldNode', {
          isReplaceable: true,
          replacement: { new_node_id: 'NewNode' },
        }),
        makeMissingNodeType('MissingNode', {
          nodeId: '2',
          cnrId: 'some-pack',
        }),
      ])
      await nextTick()

      const types = groups.allErrorGroups.value.map((g) => g.type)
      expect(types).toContain('swap_nodes')
      expect(types).toContain('missing_node')
    })

    it('swap_nodes has lower priority than missing_node', async () => {
      const { groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('OldNode', {
          isReplaceable: true,
          replacement: { new_node_id: 'NewNode' },
        }),
        makeMissingNodeType('MissingNode', {
          nodeId: '2',
          cnrId: 'some-pack',
        }),
      ])
      await nextTick()

      const swapIdx = groups.allErrorGroups.value.findIndex(
        (g) => g.type === 'swap_nodes',
      )
      const missingIdx = groups.allErrorGroups.value.findIndex(
        (g) => g.type === 'missing_node',
      )
      expect(swapIdx).toBeLessThan(missingIdx)
    })

    it('places every error-severity group before missing-severity groups', async () => {
      const { store, groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      store.recordPromptError(ROOT, {
        type: 'prompt_no_outputs',
        message: 'No outputs',
        details: '',
      })
      store.recordNodeErrors(ROOT, {
        '1': nodeError([validationError('required_input_missing', 'model')]),
      })
      store.surfaceMissingModels(ROOT, [
        makeModel('model.safetensors', { nodeId: '2' }),
      ])
      store.surfaceMissingMedia(ROOT, [
        makeMedia('portrait.png', { nodeId: '3' }),
      ])
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('MissingNode', {
          nodeId: '4',
          cnrId: 'missing-pack',
        }),
      ])
      await nextTick()

      const errorIndices = groups.allErrorGroups.value.flatMap((group, index) =>
        group.severity === 'error' ? [index] : [],
      )
      const missingIndices = groups.allErrorGroups.value.flatMap(
        (group, index) => (group.severity === 'missing' ? [index] : []),
      )

      expect(errorIndices.length).toBeGreaterThan(0)
      expect(missingIndices.length).toBeGreaterThan(0)
      expect(Math.max(...errorIndices)).toBeLessThan(
        Math.min(...missingIndices),
      )
    })

    it('uses fallback catalog grouping for unknown node validation errors', async () => {
      const { store, groups } = createErrorGroups()
      store.recordNodeErrors(ROOT, {
        '1': {
          class_type: 'KSampler',
          dependent_outputs: [],
          errors: [
            {
              type: 'value_not_valid',
              message: 'Value not valid',
              details: 'some detail',
            },
          ],
        },
      })
      await nextTick()

      const execGroups = groups.allErrorGroups.value.filter(
        (g) => g.type === 'execution',
      )
      expect(execGroups.length).toBeGreaterThan(0)
      expect(execGroups[0].groupKey).toBe('execution:unknown_validation_error')
      expect(execGroups[0].displayTitle).toBe('Validation failed')
    })

    it('resolves required_input_missing item display copy', async () => {
      const { store, groups } = createErrorGroups()
      store.recordNodeErrors(ROOT, {
        '1': {
          class_type: 'KSampler',
          dependent_outputs: [],
          errors: [
            {
              type: 'required_input_missing',
              message: 'Required input is missing',
              details: 'model',
              extra_info: {
                input_name: 'model',
              },
            },
          ],
        },
      })
      await nextTick()

      const execGroup = groups.allErrorGroups.value.find(
        (g) => g.type === 'execution',
      )
      expect(execGroup?.type).toBe('execution')
      if (execGroup?.type !== 'execution') return

      const card = execGroup.cards[0]
      const error = card.errors[0]

      expect(error.message).toBe('Required input is missing')
      expect(error.details).toBe('model')
      expect(error.catalogId).toBe('missing_connection')
      expect(error.displayTitle).toBe('Missing connection')
      expect(error.displayMessage).toBe(
        'Required input slots have no connection feeding them.',
      )
      expect(error.displayDetails).toBe(
        'KSampler is missing a required input: model',
      )
      expect(error.displayItemLabel).toBe('KSampler - model')
      expect(error.toastTitle).toBe('Required input missing')
      expect(error.toastMessage).toBe(
        'KSampler is missing a required input: model',
      )
    })

    it('groups lifted boundary errors under the host node card', async () => {
      const { store, groups } = createErrorGroups()
      const { rootGraph, host } = createBoundaryLinkedSubgraph({
        interiorType: 'InteriorClass',
      })
      vi.mocked(getNodeByExecutionId).mockImplementation((_, nodeId) => {
        const [hostId, interiorId] = nodeId.split(':').map(Number)
        const subgraphNode = rootGraph.getNodeById(toNodeId(hostId))
        return interiorId && subgraphNode instanceof SubgraphNode
          ? (subgraphNode.subgraph.getNodeById(toNodeId(interiorId)) ?? null)
          : subgraphNode
      })
      store.recordNodeErrors(ROOT, {
        '12:5': nodeError(
          [
            validationError(
              'required_input_missing',
              'seed_input',
              {},
              'Required input is missing',
            ),
          ],
          'InteriorClass',
        ),
      })
      await nextTick()

      const execGroup = groups.allErrorGroups.value.find(
        (g) => g.type === 'execution',
      )
      expect(execGroup?.type).toBe('execution')
      if (execGroup?.type !== 'execution') return

      const card = execGroup.cards[0]
      expect(card.nodeId).toBe('12')
      expect(card.title).toBe(host.title)
      expect(card.errors[0].displayDetails).toBe(
        `${host.title} is missing a required input: seed`,
      )
    })

    it('groups node validation errors by catalog id across node types', async () => {
      const { store, groups } = createErrorGroups()
      store.recordNodeErrors(ROOT, {
        '1': {
          class_type: 'KSampler',
          dependent_outputs: [],
          errors: [
            {
              type: 'required_input_missing',
              message: 'Required input is missing',
              details: 'model',
              extra_info: {
                input_name: 'model',
              },
            },
          ],
        },
        '2': {
          class_type: 'CLIPLoader',
          dependent_outputs: [],
          errors: [
            {
              type: 'required_input_missing',
              message: 'Required input is missing',
              details: 'clip',
              extra_info: {
                input_name: 'clip',
              },
            },
          ],
        },
      })
      await nextTick()

      const execGroups = groups.allErrorGroups.value.filter(
        (g) => g.type === 'execution',
      )
      expect(execGroups).toHaveLength(1)

      const [group] = execGroups
      expect(group.groupKey).toBe('execution:missing_connection')
      expect(group.displayTitle).toBe('Missing connection')
      expect(group.cards.map((card) => card.title)).toEqual([
        'KSampler',
        'CLIPLoader',
      ])
      expect(group.cards.flatMap((card) => card.errors)).toHaveLength(2)
    })

    it('uses general execution_failed display fields for unrecognized runtime execution errors', async () => {
      mockIsCloud.value = true
      const { store, groups } = createErrorGroups()
      store.recordExecutionError(ROOT, {
        prompt_id: 'test-prompt',
        timestamp: Date.now(),
        node_id: 5,
        node_type: 'KSampler',
        executed: [],
        exception_type: 'RuntimeError',
        exception_message: 'Seed must be odd',
        traceback: ['line 1', 'line 2'],
        current_inputs: {},
        current_outputs: {},
      })
      await nextTick()

      const execGroups = groups.allErrorGroups.value.filter(
        (g) => g.type === 'execution',
      )
      expect(execGroups.length).toBeGreaterThan(0)
      expect(execGroups[0].cards[0].errors[0]).toMatchObject({
        message: 'RuntimeError: Seed must be odd',
        details: 'line 1\nline 2',
        isRuntimeError: true,
        exceptionType: 'RuntimeError',
        jobId: 'test-prompt',
        catalogId: 'execution_failed',
        displayTitle: 'Execution failed',
        displayMessage: 'Node threw an error during execution.',
        displayItemLabel: 'KSampler',
        toastTitle: 'KSampler failed',
        toastMessage:
          'This node threw an error during execution. Check its inputs or try a different configuration.',
      })
    })

    it.for([{ traceback: null }, { traceback: undefined }])(
      'renders a runtime execution error that arrives with traceback $traceback',
      async ({ traceback }) => {
        const { store, groups } = createErrorGroups()
        store.recordExecutionError(ROOT, {
          ...runtimeError(5),
          node_type: 'KSampler',
          exception_type: 'RuntimeError',
          exception_message: 'boom',
          traceback,
        })
        await nextTick()

        const execGroup = groups.allErrorGroups.value.find(
          (g) => g.type === 'execution',
        )
        expect(execGroup?.type).toBe('execution')
        if (execGroup?.type !== 'execution') return
        expect(execGroup.cards[0].errors[0]).toMatchObject({
          message: 'RuntimeError: boom',
          isRuntimeError: true,
        })
        expect(execGroup.cards[0].errors[0].details).toBeUndefined()
      },
    )

    it('renders an unnormalisable execution error as a blocking unlocated card', async () => {
      const { store, groups } = createErrorGroups()
      store.recordExecutionError(ROOT, runtimeError('not::a-node'))
      await nextTick()

      const executionGroup = groups.allErrorGroups.value.find(
        (group) => group.type === 'execution',
      )
      expect(executionGroup).toMatchObject({
        severity: 'error',
        count: 1,
      })
      if (executionGroup?.type !== 'execution') return
      expect(executionGroup.cards[0]).toMatchObject({
        id: 'exec-not::a-node',
        title: 'KSampler',
      })
      expect(executionGroup.cards[0].nodeId).toBeUndefined()
      expect(groups.errorNodeCount.value).toBe(1)
    })

    it('counts an unlocated node once across validation and runtime errors', async () => {
      const { store, groups } = createErrorGroups()
      store.recordNodeErrors(ROOT, {
        'not::a-node': nodeError([
          validationError('required_input_missing', 'clip'),
        ]),
      })
      await nextTick()
      expect(groups.errorNodeCount.value).toBe(1)

      store.recordExecutionError(ROOT, runtimeError('not::a-node'))
      await nextTick()

      expect(groups.errorNodeCount.value).toBe(1)
    })

    it.for([{ nodeId: null }, { nodeId: undefined }])(
      'excludes prompt and runtime errors without a node ID from affected nodes: $nodeId',
      async ({ nodeId }) => {
        const { store, groups } = createErrorGroups()
        store.recordPromptError(ROOT, {
          type: 'prompt_no_outputs',
          message: 'No outputs',
          details: '',
        })
        store.recordExecutionError(ROOT, runtimeError(nodeId))
        await nextTick()

        expect(groups.allErrorGroups.value).toHaveLength(2)
        expect(groups.errorNodeCount.value).toBe(0)
      },
    )

    it('renders an unnormalisable matching model error as an unlocated card', async () => {
      vi.mocked(getExecutionIdByNode).mockReturnValue(
        fromAny<NodeExecutionId, string>('not::a-node'),
      )
      const fixture = createUnnormalisableModelErrorFixture()
      const { store, groups } = createErrorGroups()
      store.surfaceMissingModels(ROOT, fixture.missingModels)
      store.recordNodeErrors(ROOT, fixture.nodeErrors)
      await nextTick()

      const executionGroup = groups.allErrorGroups.value.find(
        (group) => group.type === 'execution',
      )
      expect(executionGroup).toMatchObject({
        severity: 'error',
        count: 1,
      })
      if (executionGroup?.type !== 'execution') return
      expect(executionGroup.cards[0]).toMatchObject({
        id: 'node-not::a-node',
        title: 'CheckpointLoaderSimple',
      })
      expect(executionGroup.cards[0].nodeId).toBeUndefined()
    })

    it('adds display fields for targeted runtime execution errors', async () => {
      mockIsCloud.value = true
      const { store, groups } = createErrorGroups()
      store.recordExecutionError(ROOT, {
        prompt_id: 'test-prompt',
        timestamp: Date.now(),
        node_id: 5,
        node_type: 'KSampler',
        executed: [],
        exception_type: 'torch.OutOfMemoryError',
        exception_message:
          'Allocation on device 0 failed.\nThis error means you ran out of memory on your GPU.',
        traceback: ['line 1', 'line 2'],
        current_inputs: {},
        current_outputs: {},
      })
      await nextTick()

      const execGroup = groups.allErrorGroups.value.find(
        (g) => g.type === 'execution',
      )
      expect(execGroup?.type).toBe('execution')
      if (execGroup?.type !== 'execution') return

      const error = execGroup.cards[0].errors[0]
      expect(error.message).toContain('torch.OutOfMemoryError:')
      expect(error.catalogId).toBe('out_of_memory')
      expect(error.displayMessage).toBe(
        'Not enough GPU memory. Try reducing image resolution or batch size and run again.',
      )
      expect(error.displayItemLabel).toBe('KSampler')
      expect(error.toastTitle).toBe('Generation failed')
    })

    it('includes prompt error when present', async () => {
      const { store, groups } = createErrorGroups()
      store.recordPromptError(ROOT, {
        type: 'prompt_no_outputs',
        message: 'No outputs',
        details: '',
      })
      await nextTick()

      const promptGroup = groups.allErrorGroups.value.find(
        (g) =>
          g.type === 'execution' && g.displayTitle === 'Prompt has no outputs',
      )
      expect(promptGroup).toBeDefined()
    })

    it('shows the errors of the graph on screen after the canvas switches graphs', async () => {
      const { store, groups } = createErrorGroups()
      store.recordPromptError(ROOT, {
        type: 'prompt_no_outputs',
        message: 'No outputs',
        details: '',
      })
      useMissingNodesErrorStore().setMissingNodeTypes(ROOT, [
        makeMissingNodeType('NodeA', { cnrId: 'pack-1' }),
      ])
      store.surfaceMissingModels(ROOT, [makeModel('model_a.safetensors')])

      showGraphOnCanvas(new LGraph())
      await nextTick()
      const onOtherGraph = groups.allErrorGroups.value.map((g) => g.type)
      showGraphOnCanvas(app.rootGraph)
      await nextTick()

      expect({
        onOtherGraph,
        backOnErroredGraph: groups.allErrorGroups.value.map((g) => g.type),
      }).toEqual({
        onOtherGraph: [],
        backOnErroredGraph: ['execution', 'missing_node', 'missing_model'],
      })
    })

    it("shows ingest's model_not_ready run refusal unchanged as the overlay title and text", async () => {
      mockIsCloud.value = true
      const message =
        'my_style_v2.safetensors is still being added to this deployment. Try again when it shows Ready.'
      const promptError = normalizePromptError({
        type: 'model_not_ready',
        message,
        details: '',
      })
      assert(promptError)
      useExecutionErrorStore().recordPromptError(ROOT, promptError)
      const pinia = getActivePinia()
      assert(pinia)
      render(
        defineComponent({
          setup: () => useErrorOverlayState(),
          template: `
            <span data-testid="title">{{ overlayTitle }}</span>
            <span data-testid="message">{{ overlayMessage }}</span>
          `,
        }),
        {
          global: {
            plugins: [
              pinia,
              createI18n({ legacy: false, locale: 'en', messages: { en: {} } }),
            ],
          },
        },
      )
      await nextTick()

      expect(screen.getByTestId('title').textContent).toBe(message)
      expect(screen.getByTestId('message').textContent).toBe(message)
    })

    it('carries prompt error details onto the card item', async () => {
      const { store, groups } = createErrorGroups()
      store.recordPromptError(ROOT, {
        type: 'apply_failed',
        message: 'An agent edit could not be applied to the workflow document.',
        details: 'op_rejected: unknown_widget at seed',
      })
      await nextTick()

      const promptGroup = groups.allErrorGroups.value.find(
        (g) => g.groupKey === 'execution:prompt:apply_failed',
      )
      expect(promptGroup).toBeDefined()
      const details =
        promptGroup && 'cards' in promptGroup
          ? promptGroup.cards[0]?.errors[0]?.details
          : undefined
      expect(details).toBe('op_rejected: unknown_widget at seed')
    })

    it('includes prompt error when a node is selected', async () => {
      const { store, groups } = createErrorGroups()
      selectedItems.value = [addNode(1)]
      store.recordPromptError(ROOT, {
        type: 'prompt_no_outputs',
        message: 'No outputs',
        details: '',
      })
      await nextTick()

      const promptGroup = groups.allErrorGroups.value.find(
        (g) =>
          g.type === 'execution' && g.displayTitle === 'Prompt has no outputs',
      )
      expect(promptGroup).toBeDefined()
    })

    it('sorts cards within an execution group by nodeId numerically', async () => {
      const { store, groups } = createErrorGroups()
      store.recordNodeErrors(ROOT, {
        '10': {
          class_type: 'KSampler',
          dependent_outputs: [],
          errors: [{ type: 'err', message: 'Error', details: '' }],
        },
        '2': {
          class_type: 'KSampler',
          dependent_outputs: [],
          errors: [{ type: 'err', message: 'Error', details: '' }],
        },
        '1': {
          class_type: 'KSampler',
          dependent_outputs: [],
          errors: [{ type: 'err', message: 'Error', details: '' }],
        },
      })
      await nextTick()

      const execGroup = groups.allErrorGroups.value.find(
        (g) => g.type === 'execution',
      )
      const nodeIds = execGroup?.cards.map((c) => c.nodeId)
      expect(nodeIds).toEqual(['1', '2', '10'])
    })

    it('sorts cards with subpath nodeIds before higher root IDs', async () => {
      const { store, groups } = createErrorGroups()
      store.recordNodeErrors(ROOT, {
        '2': {
          class_type: 'KSampler',
          dependent_outputs: [],
          errors: [{ type: 'err', message: 'Error', details: '' }],
        },
        '1:20': {
          class_type: 'KSampler',
          dependent_outputs: [],
          errors: [{ type: 'err', message: 'Error', details: '' }],
        },
        '1': {
          class_type: 'KSampler',
          dependent_outputs: [],
          errors: [{ type: 'err', message: 'Error', details: '' }],
        },
      })
      await nextTick()

      const execGroup = groups.allErrorGroups.value.find(
        (g) => g.type === 'execution',
      )
      const nodeIds = execGroup?.cards.map((c) => c.nodeId)
      expect(nodeIds).toEqual(['1', '1:20', '2'])
    })

    it('sorts deeply nested nodeIds by each segment numerically', async () => {
      const { store, groups } = createErrorGroups()
      store.recordNodeErrors(ROOT, {
        '10:11:99': {
          class_type: 'KSampler',
          dependent_outputs: [],
          errors: [{ type: 'err', message: 'Error', details: '' }],
        },
        '10:11:12': {
          class_type: 'KSampler',
          dependent_outputs: [],
          errors: [{ type: 'err', message: 'Error', details: '' }],
        },
        '10:2': {
          class_type: 'KSampler',
          dependent_outputs: [],
          errors: [{ type: 'err', message: 'Error', details: '' }],
        },
      })
      await nextTick()

      const execGroup = groups.allErrorGroups.value.find(
        (g) => g.type === 'execution',
      )
      const nodeIds = execGroup?.cards.map((c) => c.nodeId)
      expect(nodeIds).toEqual(['10:2', '10:11:12', '10:11:99'])
    })
  })

  describe('filteredGroups', () => {
    it('returns all groups when search query is empty', async () => {
      const { store, groups } = createErrorGroups()
      store.recordNodeErrors(ROOT, {
        '1': {
          class_type: 'KSampler',
          dependent_outputs: [],
          errors: [{ type: 'value_error', message: 'Bad value', details: '' }],
        },
      })
      await nextTick()

      expect(groups.filteredGroups.value.length).toBeGreaterThan(0)
    })

    it.for([
      { query: 'sampler', nodeIds: ['1'] },
      { query: 'FILE NOT', nodeIds: ['2'] },
      { query: 'validation failed', nodeIds: ['1', '2'] },
      { query: 'unrecognized', nodeIds: ['1'] },
      { query: '2', nodeIds: ['2'] },
      { query: 'mixer', nodeIds: ['1'] },
      { query: 'mixer range', nodeIds: ['1'] },
      { query: 'mixer file', nodeIds: [] },
      { query: 'vae', nodeIds: [] },
    ])(
      'shows the error cards that match "$query"',
      async ({ query, nodeIds }) => {
        vi.mocked(resolveNodeDisplayName).mockImplementation((node) =>
          String(node?.title ?? ''),
        )
        addNode(1).title = 'Seed Mixer'
        const { store, groups, searchQuery } = createErrorGroups()
        store.recordNodeErrors(ROOT, {
          '1': {
            class_type: 'KSampler',
            dependent_outputs: [],
            errors: [
              {
                type: 'value_error',
                message: 'Value error in sampler',
                details: 'seed out of range',
              },
            ],
          },
          '2': {
            class_type: 'CLIPLoader',
            dependent_outputs: [],
            errors: [
              {
                type: 'file_not_found',
                message: 'File not found',
                details: '',
              },
            ],
          },
        })
        searchQuery.value = query
        await nextTick()

        expect(
          groups.filteredGroups.value.flatMap((group) =>
            group.type === 'execution'
              ? group.cards.map((card) => card.nodeId)
              : [],
          ),
        ).toEqual(nodeIds)
      },
    )
  })

  describe('missingModelGroups', () => {
    it('returns empty array when no missing models', () => {
      const { groups } = createErrorGroups()
      expect(groups.missingModelGroups.value).toEqual([])
    })

    it('groups asset-supported models by directory', async () => {
      const { store, groups } = createErrorGroups()
      store.surfaceMissingModels(ROOT, [
        makeModel('model_a.safetensors', {
          directory: 'checkpoints',
          isAssetSupported: true,
        }),
        makeModel('model_b.safetensors', {
          nodeId: '2',
          directory: 'checkpoints',
          isAssetSupported: true,
        }),
        makeModel('lora_a.safetensors', {
          nodeId: '3',
          directory: 'loras',
          isAssetSupported: true,
        }),
      ])
      await nextTick()

      expect(groups.missingModelGroups.value).toHaveLength(2)
      const ckptGroup = groups.missingModelGroups.value.find(
        (g) => g.directory === 'checkpoints',
      )
      expect(ckptGroup?.models).toHaveLength(2)
      expect(ckptGroup?.isAssetSupported).toBe(true)
    })

    it('puts unsupported models in a separate group', async () => {
      const { store, groups } = createErrorGroups()
      store.surfaceMissingModels(ROOT, [
        makeModel('model_a.safetensors', {
          directory: 'checkpoints',
          isAssetSupported: true,
        }),
        makeModel('custom_model.safetensors', {
          nodeId: '2',
          isAssetSupported: false,
        }),
      ])
      await nextTick()

      expect(groups.missingModelGroups.value).toHaveLength(2)
      const unsupported = groups.missingModelGroups.value.find(
        (g) => !g.isAssetSupported,
      )
      expect(unsupported?.models).toHaveLength(1)
    })

    it('merges same-named models into one view model with multiple referencingNodes', async () => {
      const { store, groups } = createErrorGroups()
      store.surfaceMissingModels(ROOT, [
        makeModel('shared_model.safetensors', {
          nodeId: '1',
          widgetName: 'ckpt_name',
          directory: 'checkpoints',
          isAssetSupported: true,
        }),
        makeModel('shared_model.safetensors', {
          nodeId: '2',
          widgetName: 'ckpt_name',
          directory: 'checkpoints',
          isAssetSupported: true,
        }),
      ])
      await nextTick()

      expect(groups.missingModelGroups.value).toHaveLength(1)
      const model = groups.missingModelGroups.value[0].models[0]
      expect(model.name).toBe('shared_model.safetensors')
      expect(model.referencingNodes).toHaveLength(2)
    })

    it('groups non-asset-supported models by directory in OSS', async () => {
      const { store, groups } = createErrorGroups()
      store.surfaceMissingModels(ROOT, [
        makeModel('model_a.safetensors', {
          directory: 'checkpoints',
          isAssetSupported: false,
        }),
        makeModel('model_b.safetensors', {
          nodeId: '2',
          directory: 'checkpoints',
          isAssetSupported: false,
        }),
        makeModel('lora_a.safetensors', {
          nodeId: '3',
          directory: 'loras',
          isAssetSupported: false,
        }),
      ])
      await nextTick()

      expect(groups.missingModelGroups.value).toHaveLength(2)
      const ckptGroup = groups.missingModelGroups.value.find(
        (g) => g.directory === 'checkpoints',
      )
      expect(ckptGroup?.models).toHaveLength(2)
      expect(ckptGroup?.isAssetSupported).toBe(false)
      const loraGroup = groups.missingModelGroups.value.find(
        (g) => g.directory === 'loras',
      )
      expect(loraGroup?.models).toHaveLength(1)
    })

    it('does not lump non-asset-supported models into UNSUPPORTED group in OSS', async () => {
      const { store, groups } = createErrorGroups()
      store.surfaceMissingModels(ROOT, [
        makeModel('model_a.safetensors', {
          directory: 'checkpoints',
          isAssetSupported: false,
        }),
        makeModel('lora_a.safetensors', {
          nodeId: '2',
          directory: 'loras',
          isAssetSupported: false,
        }),
      ])
      await nextTick()

      const unsupported = groups.missingModelGroups.value.find(
        (g) => g.directory === null && !g.isAssetSupported,
      )
      expect(unsupported).toBeUndefined()
    })

    it('drops the missing_model group while its warning is off and restores it when on', async () => {
      const { store, groups } = createErrorGroups()
      const settingStore = useSettingStore()
      store.surfaceMissingModels(ROOT, [makeModel('model_a.safetensors')])
      await nextTick()
      expect(groups.missingModelGroups.value).toHaveLength(1)

      settingStore.settingValues['Comfy.ErrorSystem.ShowMissingModels'] = false
      await nextTick()

      expect(groups.missingModelGroups.value).toEqual([])
      expect(
        groups.allErrorGroups.value.some((g) => g.type === 'missing_model'),
      ).toBe(false)

      settingStore.settingValues['Comfy.ErrorSystem.ShowMissingModels'] = true
      await nextTick()

      expect(groups.missingModelGroups.value).toHaveLength(1)
    })

    it('includes missing_model group in allErrorGroups', async () => {
      const { store, groups } = createErrorGroups()
      store.surfaceMissingModels(ROOT, [makeModel('model_a.safetensors')])
      await nextTick()

      const modelGroup = groups.allErrorGroups.value.find(
        (g) => g.type === 'missing_model',
      )
      expect(modelGroup).toBeDefined()
      expect(modelGroup?.groupKey).toBe('missing_model')
      expect(modelGroup?.displayTitle).toBe('Missing Models')
    })
  })

  describe('missingModelGroups (Cloud)', () => {
    beforeEach(() => {
      mockIsCloud.value = true
    })

    afterEach(() => {
      mockIsCloud.value = false
    })

    it('puts unsupported models into UNSUPPORTED group in Cloud', async () => {
      const { store, groups } = createErrorGroups()
      store.surfaceMissingModels(ROOT, [
        makeModel('model_a.safetensors', {
          directory: 'checkpoints',
          isAssetSupported: false,
        }),
        makeModel('model_b.safetensors', {
          nodeId: '2',
          directory: 'loras',
          isAssetSupported: false,
        }),
      ])
      await nextTick()

      expect(groups.missingModelGroups.value).toHaveLength(1)
      expect(groups.missingModelGroups.value[0].isAssetSupported).toBe(false)
      expect(groups.missingModelGroups.value[0].directory).toBeNull()
    })

    it('groups asset-supported models by directory in Cloud', async () => {
      const { store, groups } = createErrorGroups()
      store.surfaceMissingModels(ROOT, [
        makeModel('model_a.safetensors', {
          directory: 'checkpoints',
          isAssetSupported: true,
        }),
        makeModel('model_b.safetensors', {
          nodeId: '2',
          directory: 'loras',
          isAssetSupported: true,
        }),
      ])
      await nextTick()

      expect(groups.missingModelGroups.value).toHaveLength(2)
      expect(
        groups.missingModelGroups.value.every((g) => g.isAssetSupported),
      ).toBe(true)
    })
  })

  describe('selection does not shrink displayed groups', () => {
    it('missingModelGroups returns total candidates regardless of selection', async () => {
      const { store, groups } = createErrorGroups()
      store.surfaceMissingModels(ROOT, [
        makeModel('a.safetensors', { nodeId: '1', directory: 'checkpoints' }),
        makeModel('b.safetensors', { nodeId: '2', directory: 'checkpoints' }),
      ])
      const selectedNode = addNode(1)
      addNode(2)
      selectedItems.value = [selectedNode]
      await nextTick()

      expect(groups.missingModelGroups.value).toHaveLength(1)
      expect(groups.missingModelGroups.value[0].models).toHaveLength(2)
      expect(
        groups.filteredGroups.value.find((g) => g.type === 'missing_model')
          ?.count,
      ).toBe(2)
    })
  })

  describe('missing media counting', () => {
    it('counts missing media by affected node rows, not grouped filenames', async () => {
      const { store, groups } = createErrorGroups()
      store.surfaceMissingMedia(ROOT, [
        makeMedia('shared.png', { nodeId: '1', nodeType: 'LoadImage' }),
        makeMedia('shared.png', { nodeId: '2', nodeType: 'PreviewImage' }),
      ])
      await nextTick()
      expect(groups.missingMediaGroups.value).toHaveLength(1)
      expect(groups.missingMediaGroups.value[0].items).toHaveLength(1)
      expect(
        groups.missingMediaGroups.value[0].items[0].referencingNodes,
      ).toHaveLength(2)

      const missingMediaGroup = groups.allErrorGroups.value.find(
        (group) => group.type === 'missing_media',
      )
      expect(missingMediaGroup?.displayTitle).toBe('Missing Inputs')
    })
  })

  describe('missing resource absorption', () => {
    it.for([
      { kind: 'models', settingId: 'Comfy.ErrorSystem.ShowMissingModels' },
      { kind: 'media', settingId: 'Comfy.Workflow.ShowMissingMediaWarning' },
    ] as const)(
      'keeps execution errors visible when $kind warnings are disabled',
      async ({ kind, settingId }) => {
        const { store, groups } = createErrorGroups()
        const errorClassification = useErrorClassification()
        const inputName = kind === 'models' ? 'ckpt_name' : 'image'
        if (kind === 'models') {
          store.surfaceMissingModels(ROOT, [makeModel('missing.safetensors')])
        } else {
          store.surfaceMissingMedia(ROOT, [
            makeMedia('missing.png', { nodeId: '1' }),
          ])
        }
        store.recordNodeErrors(ROOT, {
          '1': nodeError([validationError('value_not_in_list', inputName)]),
        })
        await nextTick()
        expect(errorClassification.value.hasBlockingError).toBe(false)

        useSettingStore().settingValues[settingId] = false
        await nextTick()

        expect(errorClassification.value.hasBlockingError).toBe(true)
        expect(groups.allErrorGroups.value).toEqual([
          expect.objectContaining({ type: 'execution', severity: 'error' }),
        ])
        expect(store.nodeErrorsFor(ROOT)).not.toBeNull()

        useSettingStore().settingValues[settingId] = true
        await nextTick()
        expect(errorClassification.value.hasBlockingError).toBe(false)
        expect(groups.allErrorGroups.value).toEqual([
          expect.objectContaining({
            severity: 'missing',
            blockedLastRun: true,
          }),
        ])
      },
    )

    it('keeps unresolved prompt errors when the missing-node warning is disabled', async () => {
      const { store, groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      const errorClassification = useErrorClassification()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('MissingNode', { cnrId: 'missing-pack' }),
      ])
      const promptError = {
        type: 'missing_node_type',
        message: 'MissingNode is unavailable',
        details: '',
      }
      store.recordPromptError(ROOT, promptError)
      await nextTick()

      useSettingStore().settingValues['Comfy.ErrorSystem.ShowMissingNodes'] =
        false
      store.retireResolvedMissingNodePromptError(ROOT)
      await nextTick()

      expect(store.promptErrorFor(ROOT)).toEqual(promptError)
      expect(errorClassification.value.hasBlockingError).toBe(true)
      expect(groups.allErrorGroups.value).toEqual([
        expect.objectContaining({ type: 'execution', severity: 'error' }),
      ])

      missingNodesStore.removeMissingNodesByType(ROOT, ['MissingNode'])
      store.retireResolvedMissingNodePromptError(ROOT)
      await nextTick()
      expect(store.promptErrorFor(ROOT)).toBeNull()
      expect(errorClassification.value.hasBlockingError).toBe(false)
    })

    it('absorbs a tracked missing-node prompt error into its pack group', async () => {
      const { store, groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('MissingNode', { cnrId: 'missing-pack' }),
      ])
      store.recordPromptError(ROOT, {
        type: 'missing_node_type',
        message: 'MissingNode is unavailable',
        details: '',
      })
      await nextTick()

      expect(
        groups.allErrorGroups.value.map((group) => group.groupKey),
      ).not.toContain('execution:prompt:missing_node_type')
      expect(
        groups.allErrorGroups.value.find(
          (group) => group.type === 'missing_node',
        ),
      ).toMatchObject({
        severity: 'missing',
        blockedLastRun: true,
      })
    })

    it('marks the swap section when all missing node types are replaceable', async () => {
      const { store, groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('OldNode', {
          isReplaceable: true,
          replacement: { new_node_id: 'NewNode' },
        }),
      ])
      store.recordPromptError(ROOT, {
        type: 'missing_node_type',
        message: 'OldNode is unavailable',
        details: '',
      })
      await nextTick()

      expect(
        groups.allErrorGroups.value.find(
          (group) => group.type === 'swap_nodes',
        ),
      ).toMatchObject({
        severity: 'missing',
        blockedLastRun: true,
      })
      expect(
        groups.allErrorGroups.value.some((group) => group.type === 'execution'),
      ).toBe(false)
    })

    it('marks both missing-node sections when both flavors blocked the run', async () => {
      const { store, groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('OldNode', {
          isReplaceable: true,
          replacement: { new_node_id: 'NewNode' },
        }),
        makeMissingNodeType('MissingNode', {
          nodeId: '2',
          cnrId: 'missing-pack',
        }),
      ])
      store.recordPromptError(ROOT, {
        type: 'missing_node_type',
        message: 'Node types are unavailable',
        details: '',
      })
      await nextTick()

      expect(
        groups.allErrorGroups.value.find(
          (group) => group.type === 'swap_nodes',
        ),
      ).toMatchObject({ blockedLastRun: true })
      expect(
        groups.allErrorGroups.value.find(
          (group) => group.type === 'missing_node',
        ),
      ).toMatchObject({ blockedLastRun: true })
    })

    it('keeps a missing-node prompt error when no missing nodes are tracked', async () => {
      const { store, groups } = createErrorGroups()
      store.recordPromptError(ROOT, {
        type: 'missing_node_type',
        message: 'MissingNode is unavailable',
        details: '',
      })
      await nextTick()

      expect(
        groups.allErrorGroups.value.find(
          (group) => group.groupKey === 'execution:prompt:missing_node_type',
        ),
      ).toMatchObject({
        type: 'execution',
        severity: 'error',
        displayTitle: 'Missing node type',
      })
    })

    it('keeps a different prompt error when missing nodes are tracked', async () => {
      const { store, groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('MissingNode', { cnrId: 'missing-pack' }),
      ])
      store.recordPromptError(ROOT, {
        type: 'prompt_no_outputs',
        message: 'No outputs',
        details: '',
      })
      await nextTick()

      expect(
        groups.allErrorGroups.value.find(
          (group) => group.groupKey === 'execution:prompt:prompt_no_outputs',
        ),
      ).toMatchObject({
        type: 'execution',
        severity: 'error',
      })
      expect(
        groups.allErrorGroups.value.find(
          (group) => group.type === 'missing_node',
        ),
      ).toMatchObject({ blockedLastRun: false })
    })

    it('aligns blocking severity with prompt-error absorption', async () => {
      const { store } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      const errorClassification = useErrorClassification()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('MissingNode', { cnrId: 'missing-pack' }),
      ])
      store.recordPromptError(ROOT, {
        type: 'missing_node_type',
        message: 'MissingNode is unavailable',
        details: '',
      })
      await nextTick()

      expect(errorClassification.value.hasBlockingError).toBe(false)

      store.recordPromptError(ROOT, {
        type: 'prompt_no_outputs',
        message: 'No outputs',
        details: '',
      })
      await nextTick()

      expect(errorClassification.value.hasBlockingError).toBe(true)
    })

    it('does not surface a red prompt error after all missing node types are replaced', async () => {
      const { store, groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      const errorClassification = useErrorClassification()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('MissingNode', { cnrId: 'missing-pack' }),
      ])
      store.recordPromptError(ROOT, {
        type: 'missing_node_type',
        message: 'MissingNode is unavailable',
        details: '',
      })

      missingNodesStore.removeMissingNodesByType(ROOT, ['MissingNode'])
      store.retireResolvedMissingNodePromptError(ROOT)
      await nextTick()

      expect(store.promptErrorFor(ROOT)).toBeNull()
      expect(
        groups.allErrorGroups.value.some((group) => group.type === 'execution'),
      ).toBe(false)
      expect(errorClassification.value.hasBlockingError).toBe(false)
    })

    it('keeps an unrelated prompt error after missing nodes are resolved', async () => {
      const { store, groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('MissingNode', { cnrId: 'missing-pack' }),
      ])
      store.recordPromptError(ROOT, {
        type: 'prompt_no_outputs',
        message: 'No outputs',
        details: '',
      })

      missingNodesStore.removeMissingNodesByType(ROOT, ['MissingNode'])
      await nextTick()

      expect(store.promptErrorFor(ROOT)?.type).toBe('prompt_no_outputs')
      expect(
        groups.allErrorGroups.value.find(
          (group) => group.groupKey === 'execution:prompt:prompt_no_outputs',
        ),
      ).toMatchObject({ severity: 'error' })
    })

    it('keeps a missing-node prompt absorbed while missing nodes remain', async () => {
      const { store, groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('ReplaceableNode', {
          isReplaceable: true,
          replacement: { new_node_id: 'ReplacementNode' },
        }),
        makeMissingNodeType('MissingNode', {
          cnrId: 'missing-pack',
          nodeId: '2',
        }),
      ])
      store.recordPromptError(ROOT, {
        type: 'missing_node_type',
        message: 'Node types are unavailable',
        details: '',
      })

      missingNodesStore.removeMissingNodesByType(ROOT, ['ReplaceableNode'])
      await nextTick()

      expect(store.promptErrorFor(ROOT)?.type).toBe('missing_node_type')
      expect(
        groups.allErrorGroups.value.some((group) => group.type === 'execution'),
      ).toBe(false)
      expect(
        groups.allErrorGroups.value.find(
          (group) => group.type === 'missing_node',
        ),
      ).toMatchObject({ blockedLastRun: true })
    })

    it('absorbs a tracked missing model error into its missing group', async () => {
      const { store, groups } = createErrorGroups()
      store.surfaceMissingModels(ROOT, [
        makeModel('model.safetensors', {
          nodeId: '1',
          widgetName: 'ckpt_name',
          directory: 'checkpoints',
        }),
      ])
      store.recordNodeErrors(ROOT, {
        '1': nodeError(
          [
            validationError('value_not_in_list', 'ckpt_name', {
              received_value: 'model.safetensors',
            }),
          ],
          'CheckpointLoaderSimple',
        ),
      })
      await nextTick()

      expect(
        groups.allErrorGroups.value.filter(
          (group) => group.type === 'execution',
        ),
      ).toHaveLength(0)
      expect(
        groups.allErrorGroups.value.find(
          (group) => group.type === 'missing_model',
        ),
      ).toMatchObject({
        severity: 'missing',
        blockedLastRun: true,
      })
    })

    it('keeps unrelated validation errors on the same node', async () => {
      const { store, groups } = createErrorGroups()
      store.surfaceMissingModels(ROOT, [
        makeModel('model.safetensors', {
          nodeId: '1',
          widgetName: 'ckpt_name',
        }),
      ])
      store.recordNodeErrors(ROOT, {
        '1': nodeError(
          [validationError('value_bigger_than_max', 'ckpt_name')],
          'CheckpointLoaderSimple',
        ),
      })
      await nextTick()

      expect(
        groups.allErrorGroups.value.filter(
          (group) => group.type === 'execution',
        ),
      ).toHaveLength(1)
      expect(
        groups.allErrorGroups.value.find(
          (group) => group.type === 'missing_model',
        ),
      ).toMatchObject({ blockedLastRun: false })
    })

    it('keeps untracked resource-shaped validation errors', async () => {
      const { store, groups } = createErrorGroups()
      store.recordNodeErrors(ROOT, {
        '1': nodeError(
          [
            validationError('value_not_in_list', 'ckpt_name', {
              received_value: 'untracked.safetensors',
            }),
          ],
          'CheckpointLoaderSimple',
        ),
      })
      await nextTick()

      expect(
        groups.allErrorGroups.value.filter(
          (group) => group.type === 'execution',
        ),
      ).toHaveLength(1)
    })

    it('absorbs a matching run error when pending media is confirmed, preserving sibling errors', async () => {
      const { store, groups } = createErrorGroups()
      const candidate: MissingMediaCandidate = {
        ...makeMedia('portrait.png', { nodeId: '1', widgetName: 'image' }),
        isMissing: undefined,
      }
      store.surfaceMissingMedia(ROOT, [candidate])
      store.recordNodeErrors(ROOT, {
        '1': nodeError(
          [
            validationError(
              'custom_validation_failed',
              'image',
              { received_value: 'portrait.png' },
              'Invalid image file',
            ),
          ],
          'LoadImage',
        ),
        '2': nodeError(
          [
            validationError(
              'custom_validation_failed',
              'image',
              { received_value: 'portrait.png' },
              'Invalid image file',
            ),
          ],
          'LoadImage',
        ),
      })
      await nextTick()
      expect(
        groups.allErrorGroups.value.filter(
          (group) => group.type === 'execution',
        ),
      ).toMatchObject([{ count: 2 }])

      candidate.isMissing = true
      store.surfaceMissingMedia(ROOT, [candidate])
      await nextTick()

      expect(
        groups.allErrorGroups.value.filter(
          (group) => group.type === 'execution',
        ),
      ).toMatchObject([{ count: 1, cards: [{ id: 'node-2' }] }])
      expect(
        groups.allErrorGroups.value.find(
          (group) => group.type === 'missing_media',
        ),
      ).toMatchObject({ blockedLastRun: true })
    })

    it('marks a missing media group when its run error is absorbed', async () => {
      const { store, groups } = createErrorGroups()
      store.surfaceMissingMedia(ROOT, [
        makeMedia('portrait.png', {
          nodeId: '1',
          widgetName: 'image',
        }),
      ])
      store.recordNodeErrors(ROOT, {
        '1': nodeError(
          [
            validationError(
              'custom_validation_failed',
              'image',
              { received_value: 'portrait.png' },
              'Invalid image file',
            ),
          ],
          'LoadImage',
        ),
      })
      await nextTick()

      expect(
        groups.allErrorGroups.value.filter(
          (group) => group.type === 'execution',
        ),
      ).toHaveLength(0)
      expect(
        groups.allErrorGroups.value.find(
          (group) => group.type === 'missing_media',
        ),
      ).toMatchObject({ blockedLastRun: true })
    })
  })

  describe('deprecatedNodeGroups', () => {
    function seedDeprecatedNodes() {
      useDeprecatedNodesStore().nodeTypes = [
        {
          type: 'ImageBatch',
          nodeId: '2',
          isReplaceable: true,
          replacement: {
            new_node_id: 'BatchImagesNode',
            old_node_id: 'ImageBatch',
            old_widget_ids: null,
            input_mapping: null,
            output_mapping: null,
          },
        },
        {
          type: 'TextGenerate',
          nodeId: '3',
          isReplaceable: true,
          replacement: {
            new_node_id: 'TextGenerateV2',
            old_node_id: 'TextGenerate',
            old_widget_ids: null,
            input_mapping: null,
            output_mapping: null,
          },
        },
      ]
    }

    it.for([
      { query: '', expected: ['ImageBatch', 'TextGenerate'] },
      { query: 'textgen', expected: ['TextGenerate'] },
      { query: 'BatchImages', expected: ['ImageBatch'] },
      { query: 'zzzz', expected: [] },
    ])(
      'matches "$query" against the deprecated and replacement names',
      async ({ query, expected }) => {
        const { groups, searchQuery } = createErrorGroups()
        seedDeprecatedNodes()
        searchQuery.value = query
        await nextTick()

        expect(
          groups.deprecatedNodeGroups.value.map((group) => group.type),
        ).toEqual(expected)
      },
    )

    it('highlights a selected deprecated node without counting it as an error', async () => {
      const { groups } = createErrorGroups()
      selectedItems.value = [addNode(2)]
      addNode(3)
      seedDeprecatedNodes()
      await nextTick()

      expect([...groups.selectionMatchedAssetNodeIds.value]).toEqual(['2'])
      expect(groups.selectionErrorCount.value).toBe(0)
      expect(groups.errorNodeCount.value).toBe(0)
    })
  })

  describe('selection emphasis', () => {
    it.for([
      { selectedId: '65', matched: true },
      { selectedId: '42', matched: true },
      { selectedId: '43', matched: true },
      { selectedId: '99', matched: false },
    ])(
      'tracks model selection emphasis for node $selectedId: $matched',
      async ({ selectedId, matched }) => {
        const { store, groups } = createErrorGroups()
        const { host, subgraph } = addSubgraphHost(65)
        const nodesById: Record<string, LGraphNode> = {
          '65': host,
          '42': addNode(42, subgraph),
          '43': addNode(43, subgraph),
          '99': addNode(99),
        }
        selectedItems.value = [nodesById[selectedId]]
        store.surfaceMissingModels(ROOT, [
          {
            ...makeModel('missing.safetensors', { nodeId: '65' }),
            sourceExecutionId: createNodeExecutionId([65, 42]),
            promotedSources: [
              {
                executionId: createNodeExecutionId([65, 43]),
                widgetName: 'ckpt_name',
              },
            ],
          },
        ])
        await nextTick()

        expect(
          groups.selectionMatchedGroupKeys.value.has('missing_model'),
        ).toBe(matched)
        expect(groups.selectionMatchedAssetNodeIds.value).toEqual(
          new Set(matched ? ['65'] : []),
        )
        expect(groups.selectionErrorCount.value).toBe(matched ? 1 : 0)
        expect(
          groups.filteredGroups.value.find(
            (group) => group.type === 'missing_model',
          )?.count,
        ).toBe(1)
      },
    )

    it('never marks workflow-level prompt errors as matched by a selection', async () => {
      const { store, groups } = createErrorGroups()
      selectedItems.value = [addNode(1)]
      store.recordPromptError(ROOT, {
        type: 'prompt_no_outputs',
        message: 'No outputs',
        details: '',
      })
      await nextTick()

      const promptGroup = groups.allErrorGroups.value.find(
        (g) =>
          g.type === 'execution' && g.displayTitle === 'Prompt has no outputs',
      )
      expect(promptGroup).toBeDefined()
      expect(
        groups.selectionMatchedGroupKeys.value.has(promptGroup!.groupKey),
      ).toBe(false)
    })

    it('reports no selection state when nothing is selected', async () => {
      const { store, groups } = createErrorGroups()
      store.recordNodeErrors(ROOT, {
        '1': {
          class_type: 'KSampler',
          dependent_outputs: [],
          errors: [{ type: 'value_error', message: 'Bad value', details: '' }],
        },
      })
      await nextTick()

      expect(groups.hasSelection.value).toBe(false)
      expect(groups.selectionMatchedGroupKeys.value.size).toBe(0)
      expect(groups.selectionMatchedCardIds.value.size).toBe(0)
      expect(groups.selectionErrorCount.value).toBe(0)
    })

    it('matches groups and cards of the selected error node', async () => {
      const { store, groups } = createErrorGroups()
      const selectedNode = addNode(1)
      addNode(2)
      selectedItems.value = [selectedNode]
      store.recordNodeErrors(ROOT, {
        '1': {
          class_type: 'KSampler',
          dependent_outputs: [],
          errors: [{ type: 'value_error', message: 'Bad value', details: '' }],
        },
        '2': {
          class_type: 'CLIPLoader',
          dependent_outputs: [],
          errors: [
            { type: 'file_not_found', message: 'File not found', details: '' },
          ],
        },
      })
      await nextTick()

      expect(groups.hasSelection.value).toBe(true)
      expect(groups.selectionErrorCount.value).toBe(1)
      expect(groups.selectionMatchedCardIds.value.has('node-1')).toBe(true)
      expect(groups.selectionMatchedCardIds.value.has('node-2')).toBe(false)
      expect(groups.selectionMatchedAssetNodeIds.value.size).toBe(0)
      const executionGroups = groups.filteredGroups.value.filter(
        (g) => g.type === 'execution',
      )
      const displayedCardIds = executionGroups.flatMap((g) =>
        g.cards.map((c) => c.id),
      )
      expect(displayedCardIds).toContain('node-1')
      expect(displayedCardIds).toContain('node-2')
    })

    it('narrows missing-node emphasis to packs containing the selected node', async () => {
      const { groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      const selectedNode = addNode(2)
      addNode(3)
      selectedItems.value = [selectedNode]
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('NodeB', { cnrId: 'pack-1', nodeId: '2' }),
        makeMissingNodeType('NodeC', { cnrId: 'pack-2', nodeId: '3' }),
      ])
      await nextTick()

      expect(groups.selectionMatchedGroupKeys.value.has('missing_node')).toBe(
        true,
      )
      expect(groups.selectionErrorCount.value).toBe(1)
      expect(groups.selectionMatchedAssetNodeIds.value.has('2')).toBe(true)
      expect(groups.selectionMatchedAssetNodeIds.value.has('3')).toBe(false)
      const missingNodeGroup = groups.filteredGroups.value.find(
        (g) => g.type === 'missing_node',
      )
      expect(missingNodeGroup?.count).toBe(2)
    })

    it('does not emphasize missing-node groups for unrelated selections', async () => {
      const { groups } = createErrorGroups()
      const missingNodesStore = useMissingNodesErrorStore()
      addNode(2)
      selectedItems.value = [addNode(99)]
      missingNodesStore.setMissingNodeTypes(ROOT, [
        makeMissingNodeType('NodeB', { cnrId: 'pack-1', nodeId: '2' }),
      ])
      await nextTick()

      expect(groups.selectionMatchedGroupKeys.value.has('missing_node')).toBe(
        false,
      )
      expect(groups.selectionErrorCount.value).toBe(0)
      expect(
        groups.filteredGroups.value.find((g) => g.type === 'missing_node')
          ?.count,
      ).toBe(1)
    })

    it('matches errors through graph resolution, not raw execution ids', async () => {
      const { store, groups } = createErrorGroups()
      const { subgraph } = addSubgraphHost(2)
      selectedItems.value = [addNode(5, subgraph)]
      store.recordNodeErrors(ROOT, {
        '2:5': {
          class_type: 'KSampler',
          dependent_outputs: [],
          errors: [{ type: 'value_error', message: 'Bad value', details: '' }],
        },
      })
      await nextTick()

      expect(groups.selectionErrorCount.value).toBe(1)
      expect(groups.selectionMatchedCardIds.value.has('node-2:5')).toBe(true)
    })

    it('does not match an unresolved interior id by its last segment', async () => {
      const { store, groups } = createErrorGroups()
      addSubgraphHost(2)
      selectedItems.value = [addNode(5)]
      store.recordNodeErrors(ROOT, {
        '2:5': {
          class_type: 'KSampler',
          dependent_outputs: [],
          errors: [{ type: 'value_error', message: 'Bad value', details: '' }],
        },
      })
      await nextTick()

      expect(groups.selectionErrorCount.value).toBe(0)
      expect(groups.selectionMatchedCardIds.value.has('node-2:5')).toBe(false)
    })

    it('matches interior errors when a subgraph container is selected', async () => {
      const { store, groups } = createErrorGroups()
      const { host, subgraph } = addSubgraphHost(2)
      addNode(5, subgraph)
      addNode(9)
      selectedItems.value = [host]
      store.recordNodeErrors(ROOT, {
        '2:5': {
          class_type: 'KSampler',
          dependent_outputs: [],
          errors: [{ type: 'value_error', message: 'Bad value', details: '' }],
        },
        '9': {
          class_type: 'CLIPLoader',
          dependent_outputs: [],
          errors: [
            { type: 'file_not_found', message: 'File not found', details: '' },
          ],
        },
      })
      await nextTick()

      expect(groups.selectionErrorCount.value).toBe(1)
      expect(groups.selectionMatchedCardIds.value.has('node-2:5')).toBe(true)
      expect(groups.selectionMatchedCardIds.value.has('node-9')).toBe(false)
    })
  })
})
