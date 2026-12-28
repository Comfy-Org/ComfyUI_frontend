import type { Page } from '@playwright/test'

export interface PersistedDraftPayload {
  id: string
  payload: unknown
}

type DraftStorageAction = 'read' | 'clear'

function runDraftStorageAction(
  page: Pick<Page, 'evaluate'>,
  action: DraftStorageAction,
): Promise<PersistedDraftPayload[]> {
  return page.evaluate(async (action) => {
    const drafts: { id: string; payload: unknown }[] = []
    const payloadPrefixes = [
      'Comfy.Workflow.Draft.v2:',
      'Comfy.Workflow.Draft.v3:',
    ]
    const indexPrefixes = [
      'Comfy.Workflow.DraftIndex.v2:',
      'Comfy.Workflow.DraftIndex.v3:',
    ]
    for (const key of Object.keys(localStorage)) {
      const prefix = payloadPrefixes.find((candidate) =>
        key.startsWith(candidate),
      )
      if (action === 'clear') {
        if (prefix || indexPrefixes.some((p) => key.startsWith(p)))
          localStorage.removeItem(key)
        continue
      }
      if (!prefix) continue
      const rawPayload = localStorage.getItem(key)
      if (rawPayload === null) continue
      const rest = key.slice(prefix.length)
      drafts.push({
        id: rest.includes('|') ? rest.slice(rest.indexOf('|') + 1) : rest,
        payload: JSON.parse(rawPayload),
      })
    }
    if (typeof indexedDB === 'undefined') return drafts

    const db = await new Promise<IDBDatabase | null>((resolve, reject) => {
      const request = indexedDB.open('comfy-workflow-drafts')
      let absent = false
      request.onupgradeneeded = () => {
        absent = true
        request.transaction?.abort()
      }
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => {
        if (absent && request.error?.name === 'AbortError') resolve(null)
        else reject(request.error)
      }
    })
    if (!db) return drafts
    try {
      if (!db.objectStoreNames.contains('payloads')) return drafts
      const transaction = db.transaction(
        'payloads',
        action === 'clear' ? 'readwrite' : 'readonly',
      )
      const store = transaction.objectStore('payloads')
      const read = <T>(request: IDBRequest<T>) =>
        new Promise<T>((resolve, reject) => {
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      if (action === 'clear') {
        const completed = new Promise<void>((resolve, reject) => {
          transaction.oncomplete = () => resolve()
          transaction.onerror = () => reject(transaction.error)
          transaction.onabort = () =>
            reject(
              transaction.error ??
                new DOMException('Transaction aborted', 'AbortError'),
            )
        })
        store.clear()
        await completed
        return drafts
      }
      const [keys, values] = await Promise.all([
        read(store.getAllKeys()),
        read(store.getAll()),
      ])
      keys.forEach((key, i) =>
        drafts.push({ id: String(key), payload: values[i] }),
      )
      return drafts
    } finally {
      db.close()
    }
  }, action)
}

export function readPersistedDraftPayloads(
  page: Pick<Page, 'evaluate'>,
): Promise<PersistedDraftPayload[]> {
  return runDraftStorageAction(page, 'read')
}

export async function clearPersistedDraftStorage(
  page: Pick<Page, 'evaluate'>,
): Promise<void> {
  await runDraftStorageAction(page, 'clear')
}
