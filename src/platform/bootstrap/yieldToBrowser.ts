const LAUNCHES_PER_YIELD = 50

function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = () => {
      port1.close()
      resolve()
    }
    port2.postMessage(null)
  })
}

/** Starts `launch` for every item, yielding to the browser between batches while earlier launches stay in flight; rejects with the first failure once every launch has started. */
export async function launchYielding<T>(
  items: Iterable<T>,
  launch: (item: T) => Promise<unknown>,
): Promise<void> {
  const launched: Promise<unknown>[] = []
  for (const item of items) {
    const promise = launch(item)
    launched.push(promise)
    void promise.catch(() => undefined)
    if (launched.length % LAUNCHES_PER_YIELD === 0) await yieldToBrowser()
  }
  await Promise.all(launched)
}
