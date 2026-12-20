import { readFile } from 'node:fs/promises'

import type { Page } from '@playwright/test'

import { comfyPageFixture as base } from '@e2e/fixtures/ComfyPage'
import { mockCloudBootRoutes } from '@e2e/fixtures/utils/cloudBootMocks'
import { readPersistedDraftPayloads } from '@e2e/fixtures/utils/draftStorage'
import { assetPath } from '@e2e/fixtures/utils/paths'

class WorkflowDraftSignOutHelper {
  constructor(
    private readonly storagePage: Page,
    private readonly page: Page,
  ) {}

  readStoredDrafts() {
    return readPersistedDraftPayloads(this.storagePage)
  }

  async denyDraftStorage(): Promise<void> {
    await this.page.addInitScript(() => {
      const openDatabase = IDBFactory.prototype.open
      IDBFactory.prototype.open = function (name, version) {
        if (name === 'comfy-workflow-drafts') {
          Reflect.set(window, 'workflowDraftStorageDenied', true)
          throw new DOMException('Storage access denied', 'SecurityError')
        }
        return version === undefined
          ? openDatabase.call(this, name)
          : openDatabase.call(this, name, version)
      }
    })
    await this.page.reload()
    await this.page.waitForFunction(() =>
      Reflect.get(window, 'workflowDraftStorageDenied'),
    )
  }

  async seedPrivateDraft(updatedAt = Date.now()): Promise<void> {
    await this.storagePage.evaluate(
      async (payload) => {
        const db = await new Promise<IDBDatabase>((resolve, reject) => {
          const request = indexedDB.open('comfy-workflow-drafts', 1)
          request.onupgradeneeded = () => {
            request.result.createObjectStore('payloads')
          }
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
        try {
          const transaction = db.transaction('payloads', 'readwrite')
          const completed = new Promise<void>((resolve, reject) => {
            transaction.oncomplete = () => resolve()
            transaction.onerror = () => reject(transaction.error)
            transaction.onabort = () =>
              reject(new DOMException('Transaction aborted', 'AbortError'))
          })
          transaction
            .objectStore('payloads')
            .put(payload, 'test-user-e2e:personal:private-sign-out-draft')
          await completed
        } finally {
          db.close()
        }
      },
      {
        data: (
          await readFile(
            assetPath('widgets/multiline_single_node.json'),
            'utf8',
          )
        ).replace(
          'Resize alignment probe text',
          'Private workflow prompt left behind after sign-out.',
        ),
        updatedAt,
      },
    )
  }

  async armCleanupTransactionAbort(): Promise<void> {
    await this.page.evaluate(() => {
      const deleteRecord = IDBCursor.prototype.delete
      IDBCursor.prototype.delete = function () {
        const request = deleteRecord.call(this)
        const transaction = request.transaction
        if (
          this.key === 'test-user-e2e:personal:private-sign-out-draft' &&
          transaction?.db.name === 'comfy-workflow-drafts' &&
          transaction.mode === 'readwrite' &&
          transaction.objectStoreNames.contains('payloads')
        ) {
          transaction.addEventListener('abort', () => {
            Reflect.set(window, 'workflowDraftCleanupTransactionAborted', true)
          })
          request.addEventListener('success', () => transaction.abort())
        }
        return request
      }
    })
  }

  async waitForCleanupTransactionAbort(): Promise<void> {
    await this.page.waitForFunction(() =>
      Reflect.get(window, 'workflowDraftCleanupTransactionAborted'),
    )
  }

  async holdDraftStorage({
    writeAfterClear = false,
  }: { writeAfterClear?: boolean } = {}): Promise<void> {
    await this.storagePage.evaluate(
      async ({ payload, writeAfterClear }) => {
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
          if (data?.type !== 'clear') return
          keepActive = false
          if (writeAfterClear) {
            localStorage.setItem(
              'Comfy.Workflow.DraftIndex.v3:test-user-e2e:personal',
              JSON.stringify({
                v: 2,
                updatedAt: 1,
                order: ['new-peer-draft'],
                entries: {
                  'new-peer-draft': {
                    path: 'workflows/new-peer.json',
                    name: 'new-peer',
                    isTemporary: true,
                    updatedAt: 1,
                  },
                },
              }),
            )
            const peer = db.transaction('payloads', 'readwrite')
            peer.objectStore('payloads').put(
              {
                data: '{"revision":"new peer edit"}',
                updatedAt: 1,
                persistenceEpoch: localStorage.getItem(
                  'Comfy.Workflow.DraftEpoch',
                ),
              },
              'test-user-e2e:personal:new-peer-draft',
            )
          }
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
              'test-user-e2e:personal:sign-out-draft',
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
        payload: {
          data: await readFile(assetPath('default.json'), 'utf8'),
          updatedAt: Date.now(),
        },
        writeAfterClear,
      },
    )
  }
}

export const workflowDraftSignOutTest = base.extend<{
  draftSignOut: WorkflowDraftSignOutHelper
}>({
  page: async ({ page, initialSettings }, use) => {
    await mockCloudBootRoutes(page, {
      features: { signed_out_reroute_enabled: false },
      settings: {
        'Comfy.TutorialCompleted': true,
        ...initialSettings,
      },
    })
    await page.route('**/cloud/login', (route) =>
      route.fulfill({
        contentType: 'text/html',
        body: '<!doctype html><html><body></body></html>',
      }),
    )
    await use(page)
  },
  draftSignOut: async ({ comfyPage }, use) => {
    const storagePage = await comfyPage.page.context().newPage()
    try {
      await storagePage.goto(`${comfyPage.url}/api/users`)
      await use(new WorkflowDraftSignOutHelper(storagePage, comfyPage.page))
    } finally {
      await storagePage.close()
    }
  },
})
