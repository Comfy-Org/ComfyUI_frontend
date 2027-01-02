import { fromAny } from '@total-typescript/shoehorn'
import { describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, ref, shallowRef } from 'vue'

import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useNewTabStartStore } from '@/platform/workflow/management/stores/newTabStartStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useApp } from '@/scripts/appInstance'

import {
  isTabInUse,
  isTabsOwnNewChat,
  useDismissOnSend,
  useStartScreenVisibility,
} from './useStartScreenVisibility'

vi.mock(import('@/scripts/appInstance'), () => ({ useApp: vi.fn() }))

function fakeGraph() {
  return { nodes: [] as object[], events: new EventTarget() }
}

async function flush(): Promise<void> {
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

describe('useStartScreenVisibility', () => {
  function setupVisibility() {
    const rootGraph = shallowRef(fakeGraph())
    vi.mocked(useApp).mockReturnValue(
      fromAny<ReturnType<typeof useApp>, unknown>({
        get rootGraphOrUndefined() {
          return rootGraph.value
        },
        get rootGraph() {
          return rootGraph.value
        },
        get isGraphReady() {
          return true
        },
      }),
    )
    const workflowStore = useWorkflowStore()
    const tab = new ComfyWorkflow({
      path: 'workflows/Unsaved Workflow.json',
      modified: 0,
      size: -1,
    })
    workflowStore.attachWorkflow(tab, 0)
    workflowStore.activeWorkflow = tab as LoadedComfyWorkflow
    useNewTabStartStore().offer(tab)
    const { visible } = effectScope().run(() => useStartScreenVisibility())!
    return { rootGraph, visible }
  }

  it('shows on an offered empty tab and hides once a node is added even after root graph replacement', async () => {
    const { rootGraph, visible } = setupVisibility()
    await flush()
    expect(visible.value).toBe(true)

    const replacement = fakeGraph()
    rootGraph.value = replacement
    await flush()
    replacement.nodes.push({})
    replacement.events.dispatchEvent(new Event('node:added'))
    await flush()

    expect(visible.value).toBe(false)
  })
})

describe('isTabInUse', () => {
  const ownGraph = { id: 'own' }
  const otherGraph = { id: 'other' }

  it.for([
    { case: 'own graph has nodes', shown: ownGraph, nodes: 1, inUse: true },
    {
      case: 'canvas shows previous tab',
      shown: otherGraph,
      nodes: 3,
      inUse: false,
    },
    { case: 'own graph is empty', shown: ownGraph, nodes: 0, inUse: false },
  ])('is $inUse when $case', ({ shown, nodes, inUse }) => {
    expect(
      isTabInUse({ tabGraph: ownGraph, canvasGraph: shown, nodeCount: nodes }),
    ).toBe(inUse)
  })
})

describe('useDismissOnSend & isTabsOwnNewChat', () => {
  it('dismisses the active tab only on message count increase for its own chat', async () => {
    const userMessageCount = ref(0)
    const tabA = { path: 'workflows/Untitled.json' }
    const tabB = { path: 'workflows/Other.json' }
    const activeTab = ref<object | null>(tabA)
    const showsOwnChat = ref(true)
    const dismiss = vi.fn()
    effectScope().run(() =>
      useDismissOnSend({
        userMessageCount,
        activeTab,
        showsChatOf: () => showsOwnChat.value,
        dismiss,
      }),
    )

    userMessageCount.value = 1
    await nextTick()
    expect(dismiss).toHaveBeenCalledWith(tabA)

    activeTab.value = tabB
    userMessageCount.value = 2
    await nextTick()
    expect(dismiss).toHaveBeenLastCalledWith(tabB)

    dismiss.mockClear()
    userMessageCount.value = 0
    await nextTick()
    expect(dismiss).not.toHaveBeenCalled()

    showsOwnChat.value = false
    userMessageCount.value = 1
    await nextTick()
    expect(dismiss).not.toHaveBeenCalled()
  })

  const tab = { path: 'workflows/Untitled.json' }
  const own = {
    tab,
    target: null,
    threadId: null,
    activeBlankChatId: 'blank:tab',
    tabBlankChatId: 'blank:tab',
  }

  it.for([
    { name: "the tab's own new chat", change: {}, owns: true },
    { name: 'a chat targeting this tab', change: { target: tab }, owns: true },
    {
      name: 'a chat targeting another tab',
      change: { target: { path: 'workflows/Other.json' } },
      owns: false,
    },
    { name: 'a past conversation', change: { threadId: 'th-1' }, owns: false },
    {
      name: "another tab's new chat",
      change: { activeBlankChatId: 'blank:other' },
      owns: false,
    },
  ])('isTabsOwnNewChat is $owns for $name', ({ change, owns }) => {
    expect(isTabsOwnNewChat({ ...own, ...change })).toBe(owns)
  })
})
