import type { NodeAddSource } from '@comfyorg/telemetry/types'

let currentSource: NodeAddSource = 'unknown'

export function getCurrentNodeAddSource(): NodeAddSource {
  return currentSource
}

export function withNodeAddSource<T>(source: NodeAddSource, fn: () => T): T {
  const previous = currentSource
  currentSource = source
  try {
    return fn()
  } finally {
    currentSource = previous
  }
}
