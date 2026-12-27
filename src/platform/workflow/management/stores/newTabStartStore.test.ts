import { describe, expect, it } from 'vitest'
import { nextTick } from 'vue'

import { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'

import { useNewTabStartStore } from './newTabStartStore'

function openTab(path: string): ComfyWorkflow {
  const workflowStore = useWorkflowStore()
  const tab = new ComfyWorkflow({ path, modified: 0, size: -1 })
  workflowStore.attachWorkflow(tab, workflowStore.openWorkflows.length)
  return tab
}

describe('newTabStartStore', () => {
  it('offers the start screen only on tabs it was offered on', () => {
    const store = useNewTabStartStore()
    const fresh = openTab('workflows/Unsaved Workflow.json')
    const other = openTab('workflows/other.json')

    store.offer(fresh)

    expect(store.isOffered(fresh)).toBe(true)
    expect(store.isOffered(other)).toBe(false)
    expect(store.isOffered(null)).toBe(false)
  })

  it('stops offering once dismissed', () => {
    const store = useNewTabStartStore()
    const fresh = openTab('workflows/Unsaved Workflow.json')
    store.offer(fresh)

    store.dismiss(fresh)

    expect(store.isOffered(fresh)).toBe(false)
  })

  it('forgets a tab once it closes', async () => {
    const store = useNewTabStartStore()
    const workflowStore = useWorkflowStore()
    const fresh = openTab('workflows/Unsaved Workflow.json')
    store.offer(fresh)

    await workflowStore.closeWorkflow(fresh)
    await nextTick()

    expect(store.offeredCount).toBe(0)
  })
})
