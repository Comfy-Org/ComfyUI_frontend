import { toNodeId } from '@comfyorg/graph-model/nodeId'
import { createMockCanvas } from '@comfyorg/litegraph/__fixtures__/canvasTestUtils'
import { createMockLGraphNode } from '@comfyorg/litegraph/__fixtures__/litegraphTestUtils'
import { LGraphNode } from '@comfyorg/litegraph/litegraph'
import { createTestSubgraph } from '@comfyorg/litegraph/subgraph/__fixtures__/subgraphHelpers'
import { render } from '@testing-library/vue'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed, defineComponent } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { i18n } from '@/i18n'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useApp } from '@/scripts/appInstance'
import { useSubgraphNavigationStore } from '@/stores/subgraphNavigationStore'
import { createMockLoadedWorkflow } from '@/utils/__tests__/workflowTestUtils'
import type { useAgentConsent } from '@/workbench/extensions/agent/composables/agent/useAgentConsent'
import { useAgentPanelStore } from '@/workbench/extensions/agent/stores/agent/agentPanelStore'

import { useAskAgentAboutNodes } from './useAskAgentAboutNodes'

function mountAskAgent() {
  let result: ReturnType<typeof useAskAgentAboutNodes> | undefined
  render(
    defineComponent({
      setup() {
        result = useAskAgentAboutNodes()
        return () => null
      },
    }),
    { global: { plugins: [i18n] } },
  )
  assert(result)
  return result
}

const consent = vi.hoisted(() => ({
  withConsent: vi.fn<ReturnType<typeof useAgentConsent>['withConsent']>(),
}))

vi.mock(import('@vueuse/router'), async () => {
  const { ref } = await import('vue')
  return { useRouteHash: () => ref('') }
})

vi.mock(
  import('@/workbench/extensions/agent/composables/agent/useAgentConsent'),
  () => ({
    useAgentConsent: () => ({
      accepted: computed(() => true),
      isChecking: computed(() => false),
      withConsent: consent.withConsent,
      resumeAcceptAfterReload: vi.fn(() => Promise.resolve()),
    }),
  }),
)

const KSAMPLER = createMockLGraphNode({
  id: toNodeId(7),
  title: 'KSampler',
  type: 'KSampler',
})
const VAE_DECODE = createMockLGraphNode({
  id: toNodeId(8),
  title: '',
  type: 'VAEDecode',
})

describe('useAskAgentAboutNodes', () => {
  beforeEach(() => {
    consent.withConsent.mockImplementation(async (_trigger, onAccept) => {
      onAccept()
    })
    const workflowStore = useWorkflowStore()
    Object.defineProperty(workflowStore, 'activeWorkflow', {
      configurable: true,
      value: createMockLoadedWorkflow({
        path: 'workflows/current.json',
        instanceId: 'wf-instance-1',
      }),
    })
    vi.spyOn(workflowStore, 'nodeToNodeLocatorId').mockImplementation(
      (node) =>
        `root:${node.id}` as ReturnType<
          typeof workflowStore.nodeToNodeLocatorId
        >,
    )
  })

  it('opens a closed panel on the chat and hands it the question with the nodes', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    const activeWorkflow = useWorkflowStore().activeWorkflow!
    const { askAgentAboutNodes } = mountAskAgent()

    await askAgentAboutNodes('  What does this node do? ', [
      KSAMPLER,
      VAE_DECODE,
    ])

    expect(consent.withConsent).toHaveBeenCalledWith(
      'button_click',
      expect.any(Function),
    )
    expect(panel.isOpen).toBe(true)
    expect(panel.view).toEqual({ screen: 'chat' })
    expect(panel.pendingNodeAsk).toEqual({
      text: 'What does this node do?',
      nodes: [
        { id: '7', locatorId: 'root:7', title: 'KSampler' },
        { id: '8', locatorId: 'root:8', title: 'VAEDecode' },
      ],
      workflowPath: 'workflows/current.json',
      workflowInstanceId: activeWorkflow.instanceId,
      inputMethod: 'selection_toolbox',
    })
  })

  it('records suggestion input method for example prompts', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    panel.open('topbar_button')
    const { askAgentAboutNodes } = mountAskAgent()

    await askAgentAboutNodes(
      'Explain these settings',
      [KSAMPLER],
      'selection_toolbox_suggestion',
    )

    expect(consent.withConsent).not.toHaveBeenCalled()
    expect(panel.pendingNodeAsk).toMatchObject({
      text: 'Explain these settings',
      inputMethod: 'selection_toolbox_suggestion',
    })
  })

  it('captures the entered instance before consent changes the view', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    const subgraph = createTestSubgraph()
    const node = new LGraphNode('KSampler')
    node.id = toNodeId(13)
    subgraph.add(node)
    vi.spyOn(useApp(), 'canvasOrUndefined', 'get').mockReturnValue(
      createMockCanvas({ graph: subgraph }),
    )
    Object.assign(useSubgraphNavigationStore(), {
      currentHostPath: [toNodeId(71)],
    })
    consent.withConsent.mockImplementation(async (_trigger, onAccept) => {
      Object.assign(useSubgraphNavigationStore(), {
        currentHostPath: [toNodeId(70)],
      })
      onAccept()
    })

    await mountAskAgent().askAgentAboutNodes('Explain', [node])

    expect(panel.pendingNodeAsk?.nodes).toEqual([
      {
        id: '13',
        locatorId: 'root:13',
        title: 'KSampler',
        address: '71/13',
        hostPath: ['71'],
      },
    ])
  })

  it('does nothing when the agent is unavailable', async () => {
    const panel = useAgentPanelStore()
    const { canAskAgent, askAgentAboutNodes } = mountAskAgent()

    await askAgentAboutNodes('What does this node do?', [KSAMPLER])

    expect(canAskAgent.value).toBe(false)
    expect(consent.withConsent).not.toHaveBeenCalled()
    expect(panel.isOpen).toBe(false)
    expect(panel.pendingNodeAsk).toBeNull()
  })

  it('refuses an unresolved nested target without dropping it from the question', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    const subgraph = createTestSubgraph()
    const node = new LGraphNode('KSampler')
    subgraph.add(node)
    vi.spyOn(useApp(), 'canvasOrUndefined', 'get').mockReturnValue(
      createMockCanvas({ graph: subgraph }),
    )
    vi.spyOn(
      useSubgraphNavigationStore(),
      'currentHostPath',
      'get',
    ).mockReturnValue(undefined)

    await mountAskAgent().askAgentAboutNodes('Explain', [KSAMPLER, node])

    expect(panel.pendingNodeAsk).toBeNull()
    expect(useToast().toasts).toContainEqual(
      expect.objectContaining({
        kind: 'warning',
        title:
          'Cannot identify this node instance. Re-enter its subgraph and select it again.',
      }),
    )
  })

  it.for([
    { label: 'an empty question', text: '   ', nodes: [KSAMPLER] },
    {
      label: 'an empty selection',
      text: 'What does this node do?',
      nodes: [],
    },
  ])('ignores $label', async ({ text, nodes }) => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    const { askAgentAboutNodes } = mountAskAgent()

    await askAgentAboutNodes(text, nodes)

    expect(panel.isOpen).toBe(false)
    expect(panel.pendingNodeAsk).toBeNull()
  })

  it('ignores the ask when a different workflow instance opens at the same path during consent', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    const workflowStore = useWorkflowStore()
    consent.withConsent.mockImplementation(async (_trigger, onAccept) => {
      Object.defineProperty(workflowStore, 'activeWorkflow', {
        configurable: true,
        value: createMockLoadedWorkflow({
          path: 'workflows/current.json',
          instanceId: 'wf-instance-2',
        }),
      })
      onAccept()
    })
    const { askAgentAboutNodes } = mountAskAgent()

    await askAgentAboutNodes('What does this node do?', [KSAMPLER])

    expect(panel.isOpen).toBe(false)
    expect(panel.pendingNodeAsk).toBeNull()
  })

  it('leaves the panel closed when consent is declined', async () => {
    const panel = useAgentPanelStore()
    panel.enabled = true
    consent.withConsent.mockResolvedValue(undefined)
    const { askAgentAboutNodes } = mountAskAgent()

    await askAgentAboutNodes('What does this node do?', [KSAMPLER])

    expect(panel.isOpen).toBe(false)
    expect(panel.pendingNodeAsk).toBeNull()
  })
})
