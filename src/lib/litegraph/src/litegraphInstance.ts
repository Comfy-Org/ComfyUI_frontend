import type { LiteGraphGlobal } from '@comfyorg/graph-model/entityRegistry'

declare global {
  var __COMFY_LITEGRAPH_INSTANCE__: LiteGraphGlobal | undefined
}

let instance: LiteGraphGlobal | null = null
export let LiteGraph: LiteGraphGlobal

export function registerLiteGraphInstance(value: LiteGraphGlobal): void {
  instance = value
  LiteGraph = value
  globalThis.__COMFY_LITEGRAPH_INSTANCE__ = value
}

export function clearRegisteredLiteGraphTypes(): void {
  globalThis.__COMFY_LITEGRAPH_INSTANCE__?.clearRegisteredTypes()
}

export function litegraph(): LiteGraphGlobal {
  if (!instance) {
    throw new Error('LiteGraph singleton accessed before initialisation')
  }
  return instance
}
