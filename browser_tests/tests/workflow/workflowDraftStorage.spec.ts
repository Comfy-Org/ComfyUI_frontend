import { readFile } from 'node:fs/promises'

import { zComfyWorkflow } from '@comfyorg/graph-model/workflowSchema'
import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'
import { nativeLoraDraftReady } from '@e2e/fixtures/helpers/nativeLoraDraftReady'
import {
  clearPersistedDraftStorage,
  readPersistedDraftPayloads,
} from '@e2e/fixtures/utils/draftStorage'
import { assetPath } from '@e2e/fixtures/utils/paths'

test.describe('Workflow draft storage inspection', () => {
  test.use({ initialSettings: { 'Comfy.Workflow.Persist': false } })

  test('recognizes edited widgets persisted only in a subject-scoped IndexedDB draft', async ({
    comfyPage,
  }) => {
    const expected = zComfyWorkflow.parse(
      JSON.parse(
        await readFile(assetPath('inputs/native_lora_model.json'), 'utf8'),
      ),
    )
    expected.nodes[0].widgets_values = ['edited-indexeddb-draft']
    const path = 'workflows/indexeddb-readiness.json'
    const draftKey = 'readiness-draft'

    await test.step('store the edited draft without a localStorage payload', async () => {
      await clearPersistedDraftStorage(comfyPage.page)
      await comfyPage.page.evaluate(
        async ({ path, draftKey, expected }) => {
          const clientId = window.app!.api.clientId
          sessionStorage.setItem(
            `Comfy.Workflow.ActivePath:${clientId}`,
            JSON.stringify({ path, workspaceId: 'personal' }),
          )
          const db = await new Promise<IDBDatabase>((resolve, reject) => {
            const request = indexedDB.open('comfy-workflow-drafts', 1)
            request.onupgradeneeded = () =>
              request.result.createObjectStore('payloads')
            request.onsuccess = () => resolve(request.result)
            request.onerror = () => reject(request.error)
          })
          try {
            const transaction = db.transaction('payloads', 'readwrite')
            const completed = new Promise<void>((resolve, reject) => {
              transaction.oncomplete = () => resolve()
              transaction.onabort = () => reject(transaction.error)
              transaction.onerror = () => reject(transaction.error)
            })
            transaction
              .objectStore('payloads')
              .put(
                { data: JSON.stringify(expected), updatedAt: 1 },
                `user-1:personal:${draftKey}`,
              )
            await completed
          } finally {
            db.close()
          }
        },
        { path, draftKey, expected },
      )
    })

    await test.step('the readiness check observes the persisted edit', async () => {
      expect(
        await comfyPage.page.evaluate(nativeLoraDraftReady, {
          path,
          draftKey,
          expected,
          subject: 'user-1',
        }),
      ).toBe(true)
    })
  })

  test('reports an unreadable database instead of claiming there are no drafts', async ({
    comfyPage,
  }) => {
    await clearPersistedDraftStorage(comfyPage.page)
    await comfyPage.page.evaluate(async () => {
      const db = await new Promise<IDBDatabase>((resolve, reject) => {
        const request = indexedDB.open('e2e-draft-inspection', 2)
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => reject(request.error)
      })
      db.close()
      const open = indexedDB.open.bind(indexedDB)
      indexedDB.open = () => open('e2e-draft-inspection', 1)
    })

    await expect(readPersistedDraftPayloads(comfyPage.page)).rejects.toThrow(
      /VersionError/,
    )
  })

  test('treats a database that has never existed as having no drafts', async ({
    comfyPage,
  }) => {
    await clearPersistedDraftStorage(comfyPage.page)
    await comfyPage.page.evaluate(() => {
      const open = indexedDB.open.bind(indexedDB)
      indexedDB.open = () => open('e2e-missing-draft-storage')
    })

    expect(await readPersistedDraftPayloads(comfyPage.page)).toEqual([])
  })
})
