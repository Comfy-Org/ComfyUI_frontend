/** Resolves after a new task, letting queued input, rendering and timers run first, without the nested-timer clamp of `setTimeout(0)`. */
export function yieldToBrowser(): Promise<void> {
  return new Promise((resolve) => {
    const { port1, port2 } = new MessageChannel()
    port1.onmessage = () => {
      port1.close()
      resolve()
    }
    port2.postMessage(null)
  })
}
