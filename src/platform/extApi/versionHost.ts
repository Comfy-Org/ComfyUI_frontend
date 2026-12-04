import type { DocumentUid, NodeId, Unsubscribe } from './types'

/**
 * Version-neutral host dispatcher (Ben Q11 + Q21):
 * Host files call one dispatcher (`ExtApiVersionHost`) which fans out to every
 * published API version, oldest first, so shipping v2 never requires editing v1.
 */
interface ExtApiVersionAdapter {
  readonly version: string
  onDocumentOpened?(docUid: DocumentUid): void
  onDocumentClosed?(docUid: DocumentUid): void
  onNodeDoubleClicked?(docUid: DocumentUid, nodeId: NodeId): void
  onTypeColorsReapplied?(): void
  dispose?(): void
}

export interface ExtApiVersionHost {
  registerVersion(adapter: ExtApiVersionAdapter): Unsubscribe
  versions(): readonly string[]
  notifyDocumentOpened(docUid: DocumentUid): void
  notifyDocumentClosed(docUid: DocumentUid): void
  notifyNodeDoubleClicked(docUid: DocumentUid, nodeId: NodeId): void
  notifyTypeColorsReapplied(): void
  disposeAll(): void
}

export function createExtApiVersionHost(
  onError?: (version: string, hook: string, error: unknown) => void
): ExtApiVersionHost {
  const adapters: ExtApiVersionAdapter[] = []

  function fanOut(
    hook: string,
    call: (adapter: ExtApiVersionAdapter) => void
  ): void {
    for (const adapter of adapters) {
      try {
        call(adapter)
      } catch (error) {
        onError?.(adapter.version, hook, error)
      }
    }
  }

  return {
    registerVersion(adapter) {
      const existing = adapters.findIndex((a) => a.version === adapter.version)
      if (existing !== -1) adapters.splice(existing, 1)
      adapters.push(adapter)
      return () => {
        const idx = adapters.indexOf(adapter)
        if (idx !== -1) adapters.splice(idx, 1)
      }
    },
    versions: () => adapters.map((a) => a.version),
    notifyDocumentOpened(docUid) {
      fanOut('onDocumentOpened', (a) => a.onDocumentOpened?.(docUid))
    },
    notifyDocumentClosed(docUid) {
      fanOut('onDocumentClosed', (a) => a.onDocumentClosed?.(docUid))
    },
    notifyNodeDoubleClicked(docUid, nodeId) {
      fanOut('onNodeDoubleClicked', (a) =>
        a.onNodeDoubleClicked?.(docUid, nodeId)
      )
    },
    notifyTypeColorsReapplied() {
      fanOut('onTypeColorsReapplied', (a) => a.onTypeColorsReapplied?.())
    },
    disposeAll() {
      fanOut('dispose', (a) => a.dispose?.())
      adapters.length = 0
    }
  }
}
