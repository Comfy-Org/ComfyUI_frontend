interface IdleDeadline {
  didTimeout: boolean
  timeRemaining(): number
}

interface IDisposable {
  dispose(): void
}
type GlobalWindow = typeof globalThis

let _runWhenIdle: (
  targetWindow: GlobalWindow,
  callback: (idle: IdleDeadline) => void,
  timeout?: number
) => IDisposable

export let runWhenGlobalIdle: (
  callback: (idle: IdleDeadline) => void,
  timeout?: number
) => IDisposable

const ONE_FRAME_AT_64_FPS_MS = 15

;(function () {
  const safeGlobal: GlobalWindow = globalThis

  if (
    typeof safeGlobal.requestIdleCallback !== 'function' ||
    typeof safeGlobal.cancelIdleCallback !== 'function'
  ) {
    _runWhenIdle = (_targetWindow, runner, _timeout?) => {
      setTimeout(() => {
        if (disposed) {
          return
        }

        const end = Date.now() + ONE_FRAME_AT_64_FPS_MS
        const deadline: IdleDeadline = {
          didTimeout: true,
          timeRemaining() {
            return Math.max(0, end - Date.now())
          }
        }

        runner(Object.freeze(deadline))
      })

      let disposed = false
      return {
        dispose() {
          if (disposed) {
            return
          }
          disposed = true
        }
      }
    }
  } else {
    _runWhenIdle = (targetWindow: typeof safeGlobal, runner, timeout?) => {
      const handle: number = targetWindow.requestIdleCallback(
        runner,
        typeof timeout === 'number' ? { timeout } : undefined
      )

      let disposed = false
      return {
        dispose() {
          if (disposed) {
            return
          }
          disposed = true
          targetWindow.cancelIdleCallback(handle)
        }
      }
    }
  }

  runWhenGlobalIdle = (runner, timeout) =>
    _runWhenIdle(globalThis, runner, timeout)
})()
