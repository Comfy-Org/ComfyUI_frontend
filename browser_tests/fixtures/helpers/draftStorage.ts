import type { Page } from '@playwright/test'

export interface PersistedDraftPayload {
  /** `${scope}:${draftKey}`, the same id for every storage location. */
  id: string
  payload: unknown
}

/**
 * Reads every persisted workflow draft payload: IndexedDB (where the app keeps
 * them) plus localStorage (fallback layout, rescue copies and drafts that have
 * not been migrated yet). Never creates the IndexedDB database, so the app
 * still sets it up on its next load.
 */
export async function readPersistedDraftPayloads(
  page: Pick<Page, 'evaluate'>
): Promise<PersistedDraftPayload[]> {
  return await page.evaluate(async () => {
    const drafts: { id: string; payload: unknown }[] = []
    for (const key of Object.keys(localStorage)) {
      const prefix = [
        'Comfy.Workflow.Draft.v2:',
        'Comfy.Workflow.Draft.v3:'
      ].find((candidate) => key.startsWith(candidate))
      if (!prefix) continue
      const rawPayload = localStorage.getItem(key)
      if (rawPayload === null) continue
      drafts.push({
        id: key.slice(prefix.length),
        payload: JSON.parse(rawPayload)
      })
    }
    if (typeof indexedDB === 'undefined') return drafts

    const db = await new Promise<IDBDatabase | null>((resolve) => {
      const request = indexedDB.open('comfy-workflow-drafts')
      request.onupgradeneeded = () => request.transaction?.abort()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
    })
    if (!db) return drafts
    try {
      if (!db.objectStoreNames.contains('payloads')) return drafts
      const store = db
        .transaction('payloads', 'readonly')
        .objectStore('payloads')
      const read = <T>(request: IDBRequest<T>) =>
        new Promise<T>((resolve, reject) => {
          request.onsuccess = () => resolve(request.result)
          request.onerror = () => reject(request.error)
        })
      const [keys, values] = await Promise.all([
        read(store.getAllKeys()),
        read(store.getAll())
      ])
      keys.forEach((key, i) =>
        drafts.push({ id: String(key), payload: values[i] })
      )
      return drafts
    } finally {
      db.close()
    }
  })
}

/** Removes every persisted workflow draft payload and draft index. */
export async function clearPersistedDraftStorage(
  page: Pick<Page, 'evaluate'>
): Promise<void> {
  await page.evaluate(async () => {
    const draftKeys = Object.keys(localStorage).filter((key) =>
      [
        'Comfy.Workflow.Draft.v2:',
        'Comfy.Workflow.Draft.v3:',
        'Comfy.Workflow.DraftIndex.v2:',
        'Comfy.Workflow.DraftIndex.v3:'
      ].some((prefix) => key.startsWith(prefix))
    )
    for (const key of draftKeys) localStorage.removeItem(key)
    if (typeof indexedDB === 'undefined') return

    const db = await new Promise<IDBDatabase | null>((resolve) => {
      const request = indexedDB.open('comfy-workflow-drafts')
      request.onupgradeneeded = () => request.transaction?.abort()
      request.onsuccess = () => resolve(request.result)
      request.onerror = () => resolve(null)
    })
    if (!db) return
    try {
      if (!db.objectStoreNames.contains('payloads')) return
      await new Promise<void>((resolve, reject) => {
        const transaction = db.transaction('payloads', 'readwrite')
        transaction.objectStore('payloads').clear()
        transaction.oncomplete = () => resolve()
        transaction.onerror = () => reject(transaction.error)
      })
    } finally {
      db.close()
    }
  })
}
