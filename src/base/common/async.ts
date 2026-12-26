/*!
 * The idle-callback scheduling is adapted from Visual Studio Code's async.ts
 * @see https://github.com/microsoft/vscode/blob/main/src/vs/base/common/async.ts
 *
 * MIT License
 *
 * Copyright (c) 2015 - present Microsoft Corporation
 *
 * Permission is hereby granted, free of charge, to any person obtaining a copy
 * of this software and associated documentation files (the "Software"), to deal
 * in the Software without restriction, including without limitation the rights
 * to use, copy, modify, merge, publish, distribute, sublicense, and/or sell
 * copies of the Software, and to permit persons to whom the Software is
 * furnished to do so, subject to the following conditions:
 *
 * The above copyright notice and this permission notice shall be included in all
 * copies or substantial portions of the Software.
 *
 * THE SOFTWARE IS PROVIDED "AS IS", WITHOUT WARRANTY OF ANY KIND, EXPRESS OR
 * IMPLIED, INCLUDING BUT NOT LIMITED TO THE WARRANTIES OF MERCHANTABILITY,
 * FITNESS FOR A PARTICULAR PURPOSE AND NONINFRINGEMENT. IN NO EVENT SHALL THE
 * AUTHORS OR COPYRIGHT HOLDERS BE LIABLE FOR ANY CLAIM, DAMAGES OR OTHER
 * LIABILITY, WHETHER IN AN ACTION OF CONTRACT, TORT OR OTHERWISE, ARISING FROM,
 * OUT OF OR IN CONNECTION WITH THE SOFTWARE OR THE USE OR OTHER DEALINGS IN THE
 * SOFTWARE.
 */

interface IdleDeadline {
  didTimeout: boolean
  timeRemaining(): number
}

interface IDisposable {
  dispose(): void
}
type GlobalWindow = typeof globalThis

/**
 * Internal implementation function that handles the actual scheduling logic.
 * Uses feature detection to determine whether to use native requestIdleCallback
 * or fall back to setTimeout-based implementation.
 */
let _runWhenIdle: (
  targetWindow: GlobalWindow,
  callback: (idle: IdleDeadline) => void,
  timeout?: number,
) => IDisposable

/**
 * Execute the callback during the next browser idle period.
 * Falls back to setTimeout-based scheduling in browsers without native support.
 */
export let runWhenGlobalIdle: (
  callback: (idle: IdleDeadline) => void,
  timeout?: number,
) => IDisposable

// Self-invoking function to set up the idle callback implementation
;(function () {
  const safeGlobal: GlobalWindow = globalThis

  if (
    typeof safeGlobal.requestIdleCallback !== 'function' ||
    typeof safeGlobal.cancelIdleCallback !== 'function'
  ) {
    // Fallback implementation for browsers without native support (e.g., Safari)
    _runWhenIdle = (_targetWindow, runner, _timeout?) => {
      setTimeout(() => {
        if (disposed) {
          return
        }

        // Simulate IdleDeadline - give 15ms window (one frame at ~64fps)
        const end = Date.now() + 15
        const deadline: IdleDeadline = {
          didTimeout: true,
          timeRemaining() {
            return Math.max(0, end - Date.now())
          },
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
        },
      }
    }
  } else {
    // Native requestIdleCallback implementation
    _runWhenIdle = (targetWindow: typeof safeGlobal, runner, timeout?) => {
      const handle: number = targetWindow.requestIdleCallback(
        runner,
        typeof timeout === 'number' ? { timeout } : undefined,
      )

      let disposed = false
      return {
        dispose() {
          if (disposed) {
            return
          }
          disposed = true
          targetWindow.cancelIdleCallback(handle)
        },
      }
    }
  }

  runWhenGlobalIdle = (runner, timeout) =>
    _runWhenIdle(globalThis, runner, timeout)
})()
