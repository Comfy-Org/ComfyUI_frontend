import { readFile } from 'node:fs/promises'

import type { Page } from '@playwright/test'

import { comfyPageFixture as base } from '@e2e/fixtures/ComfyPage'
import { mockCloudBootRoutes } from '@e2e/fixtures/utils/cloudBootMocks'
import { assetPath } from '@e2e/fixtures/utils/paths'
import type { DraftPayloadV2 } from '@/platform/workflow/persistence/base/draftTypes'

class WorkflowDraftSignOutHelper {
  constructor(private readonly storagePage: Page) {}

  async holdDraftStorage(): Promise<void> {
    await this.storagePage.evaluate(
      async (payload: DraftPayloadV2) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('comfy-workflow-drafts', 1)
          request.onupgradeneeded = () => {
            request.result.createObjectStore('payloads')
          }
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
        const transaction = db.transaction('payloads', 'readwrite')
        const store = transaction.objectStore('payloads')
        store.put(payload, 'test-user-e2e:personal:sign-out-draft')

        await new Promise<void>((resolve, reject) => {
          transaction.oncomplete = () => resolve()
          transaction.onerror = () => reject(transaction.error)
        })

        const channel = new BroadcastChannel('comfy-workflow-drafts')
        let keepActive = true
        let queuedReads = 256
        channel.onmessage = ({ data }) => {
          if (data?.type === 'clear') keepActive = false
        }
        const held = db.transaction('payloads', 'readwrite')
        const heldStore = held.objectStore('payloads')
        held.oncomplete = () => {
          channel.close()
          db.close()
        }
        await new Promise<void>((resolve, reject) => {
          const read = () => {
            const request = heldStore.get(
              'test-user-e2e:personal:sign-out-draft'
            )
            request.onsuccess = () => {
              resolve()
              if (keepActive || queuedReads-- > 0) read()
            }
            request.onerror = () => reject(request.error)
          }
          read()
        })
      },
      {
        data: await readFile(assetPath('default.json'), 'utf8'),
        updatedAt: Date.now()
      }
    )
  }
}

export const workflowDraftSignOutTest = base.extend<{
  draftSignOut: WorkflowDraftSignOutHelper
}>({
  page: async ({ page, initialSettings }, use) => {
    await mockCloudBootRoutes(page, {
      features: {},
      settings: {
        'Comfy.TutorialCompleted': true,
        ...initialSettings
      }
    })
    await page.route('**/cloud/login', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html><body></body></html>'
      })
    )
    await use(page)
  },
  draftSignOut: async ({ comfyPage }, use) => {
    const storagePage = await comfyPage.page.context().newPage()
    try {
      await storagePage.goto(`${comfyPage.url}/api/users`)
      await use(new WorkflowDraftSignOutHelper(storagePage))
    } finally {
      await storagePage.close()
    }
  }
})
