let storesReady: Promise<void> = Promise.resolve()
let resolveStoresReady: (() => void) | undefined

export function markStoresPending(): void {
  if (resolveStoresReady) return
  storesReady = new Promise<void>((resolve) => {
    resolveStoresReady = resolve
  })
}

export function markStoresReady(): void {
  resolveStoresReady?.()
  resolveStoresReady = undefined
  storesReady = Promise.resolve()
}

export function whenStoresReady(): Promise<void> {
  return storesReady
}
