import type { Page } from '@playwright/test'

import type { DraftPayloadV2 } from '@/platform/workflow/persistence/base/draftTypes'

import type { WorkspaceStore } from '@e2e/types/globals'

/**
 * Persists the active workflow as a restored draft carrying `lineage`, through
 * the app's draft store so it lands wherever drafts live (IndexedDB or
 * localStorage), then drops the store's in-memory index as a reload would.
 */
export async function seedAgentDraftLineage(
  page: Page,
  workflowId: string,
  lineageSeq: number
): Promise<void> {
  await page.evaluate(
    ({ workflowId, lineageSeq }) => {
      const app = window.app!
      const activeWorkflow = (app.extensionManager as WorkspaceStore).workflow
        .activeWorkflow
      if (!activeWorkflow) throw new Error('no active workflow to seed')
      const draftStore = document
        .getElementById('vue-app')
        ?.__vue_app__?.config.globalProperties.$pinia._s.get('workflowDraftV2')
      if (!draftStore) throw new Error('workflow draft store is not mounted')
      const saved = draftStore.saveDraft(
        activeWorkflow.path,
        JSON.stringify(app.rootGraph.serialize()),
        { name: activeWorkflow.key, isTemporary: true }
      )
      if (!saved) throw new Error('could not persist the seeded draft')
      draftStore.setLineage(activeWorkflow.path, { workflowId, lineageSeq })
      draftStore.reset()
    },
    { workflowId, lineageSeq }
  )
}

export async function readAgentDraftLineage(
  page: Page
): Promise<DraftPayloadV2['lineage'] | null> {
  return page.evaluate(() => {
    const path = (window.app!.extensionManager as WorkspaceStore).workflow
      .activeWorkflow?.path
    const draftStore = document
      .getElementById('vue-app')
      ?.__vue_app__?.config.globalProperties.$pinia._s.get('workflowDraftV2')
    if (!path || !draftStore) throw new Error('no active workflow draft')
    return draftStore.getDraft(path)?.lineage ?? null
  })
}
