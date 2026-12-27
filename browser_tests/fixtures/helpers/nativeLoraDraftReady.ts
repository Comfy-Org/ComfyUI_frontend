import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'

import type {
  ActivePathPointer,
  DraftPayloadV2,
} from '@/platform/workflow/persistence/base/draftTypes'

export const nativeLoraDraftReady = async ({
  path,
  draftKey,
  expected,
  subject,
}: {
  path: string
  draftKey: string
  expected: ComfyWorkflowJSON
  subject?: string
}) => {
  type WidgetStateGraph = {
    nodes?: readonly {
      id?: unknown
      widgets_values?: unknown
    }[]
    definitions?: {
      subgraphs?: readonly (WidgetStateGraph & { id?: unknown })[]
    }
  }
  const widgetState = (graph: WidgetStateGraph): unknown => ({
    nodes:
      graph.nodes
        ?.toSorted((a, b) => String(a.id).localeCompare(String(b.id)))
        .map(({ id, widgets_values }) => ({
          id,
          widgets_values,
        })) ?? [],
    subgraphs:
      graph.definitions?.subgraphs
        ?.toSorted((a, b) => String(a.id).localeCompare(String(b.id)))
        .map((definition) => ({
          id: definition.id,
          widgets: widgetState(definition),
        })) ?? [],
  })

  try {
    const clientId = window.app!.api.clientId ?? window.app!.api.initialClientId
    const pointer: ActivePathPointer | null = JSON.parse(
      sessionStorage.getItem(`Comfy.Workflow.ActivePath:${clientId}`)!,
    )
    if (pointer?.path !== path) return false
    const draftScope =
      subject === undefined
        ? pointer.workspaceId
        : `${encodeURIComponent(subject)}:${pointer.workspaceId}`
    const draftId = `${draftScope}:${draftKey}`
    const readIndexedDb = async (): Promise<DraftPayloadV2 | null> => {
      if (typeof indexedDB === 'undefined') return null
      const db = await new Promise<IDBDatabase | null>((resolve) => {
        const request = indexedDB.open('comfy-workflow-drafts')
        request.onupgradeneeded = () => request.transaction?.abort()
        request.onsuccess = () => resolve(request.result)
        request.onerror = () => resolve(null)
      })
      if (!db) return null
      try {
        if (!db.objectStoreNames.contains('payloads')) return null
        return await new Promise<DraftPayloadV2 | null>((resolve, reject) => {
          const request = db
            .transaction('payloads', 'readonly')
            .objectStore('payloads')
            .get(draftId)
          request.onsuccess = () => resolve(request.result ?? null)
          request.onerror = () => reject(request.error)
        })
      } finally {
        db.close()
      }
    }
    const payload: DraftPayloadV2 | null =
      JSON.parse(
        localStorage.getItem(`Comfy.Workflow.Draft.v2:${draftId}`) ?? 'null',
      ) ?? (await readIndexedDb())
    if (typeof payload?.data !== 'string') return false
    const persisted: ComfyWorkflowJSON | null = JSON.parse(payload.data)
    if (!persisted || !Array.isArray(persisted.nodes)) return false
    return (
      JSON.stringify(widgetState(persisted)) ===
      JSON.stringify(widgetState(expected))
    )
  } catch {
    return false
  }
}
