import { describe, expect, it, vi } from 'vitest'
import { effectScope, nextTick, shallowRef } from 'vue'

import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useNewTabStartStore } from '@/platform/workflow/management/stores/newTabStartStore'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useApp } from '@/scripts/appInstance'

import { useStartScreenVisibility } from './useStartScreenVisibility'

vi.mock(import('@/scripts/appInstance'), () => ({ useApp: vi.fn() }))

function fakeGraph() {
  return { nodes: [] as object[], events: new EventTarget() }
}

function setup() {
  const rootGraph = shallowRef(fakeGraph())
  vi.mocked(useApp).mockReturnValue({
    get rootGraphOrUndefined() {
      return rootGraph.value
    },
    get rootGraph() {
      return rootGraph.value
    },
    get isGraphReady() {
      return true
    }
  } as unknown as ReturnType<typeof useApp>)
  const workflowStore = useWorkflowStore()
  const tab = new ComfyWorkflow({
    path: 'workflows/Unsaved Workflow.json',
    modified: 0,
    size: -1
  })
  workflowStore.attachWorkflow(tab, 0)
  workflowStore.activeWorkflow = tab as LoadedComfyWorkflow
  useNewTabStartStore().offer(tab)
  const { visible } = effectScope().run(() => useStartScreenVisibility())!
  return { rootGraph, visible }
}

async function flush(): Promise<void> {
  await nextTick()
  await Promise.resolve()
  await nextTick()
}

describe('useStartScreenVisibility', () => {
  it('shows on an offered tab while its graph is empty', async () => {
    const { visible } = setup()
    await flush()

    expect(visible.value).toBe(true)
  })

  it('hides once a node is added, even after the root graph was replaced', async () => {
    const { rootGraph, visible } = setup()
    await flush()

    const replacement = fakeGraph()
    rootGraph.value = replacement
    await flush()
    replacement.nodes.push({})
    replacement.events.dispatchEvent(new Event('node:added'))
    await flush()

    expect(visible.value).toBe(false)
  })
})
