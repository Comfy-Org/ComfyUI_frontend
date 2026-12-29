/**
 * Runs at most `max` tasks at a time; later tasks wait in FIFO order. A task
 * starts (and so arms its own request timeout) only when a slot frees up.
 */
export function createConcurrencyLimit(max: number) {
  let active = 0
  const queue: Array<() => void> = []

  function release() {
    active--
    queue.shift()?.()
  }

  return function run<T>(task: () => Promise<T>): Promise<T> {
    return new Promise<T>((resolve, reject) => {
      const start = () => {
        active++
        let result: Promise<T>
        try {
          result = task()
        } catch (error) {
          result = Promise.reject(error)
        }
        void result.then(resolve, reject).finally(release)
      }
      if (active < max) start()
      else queue.push(start)
    })
  }
}
