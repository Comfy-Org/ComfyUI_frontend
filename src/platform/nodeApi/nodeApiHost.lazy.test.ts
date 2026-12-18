import { fromAny } from '@total-typescript/shoehorn'
import { getActivePinia } from 'pinia'
import { describe, expect, it, onTestFinished } from 'vitest'

import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'

import { useNodeApiHost } from './nodeApiHost'
import { NODE_TYPE_HOOKS_NAME } from './v4/defs/nodeTypeHooksName'

function runtimeJoined() {
  return {
    store: Object.hasOwn(getActivePinia()?.state.value ?? {}, 'comfyApiV4'),
    nodeTypeHooks:
      useExtensionStore().isExtensionInstalled(NODE_TYPE_HOOKS_NAME)
  }
}

describe('the node API runtime', () => {
  it(
    'stays out of a session where no pack imports a served module, and joins once one does',
    { timeout: 30_000 },
    async () => {
      onTestFinished(() => {
        Reflect.deleteProperty(globalThis, Symbol.for('comfyui.nodeApi'))
      })
      const host = useNodeApiHost()

      host.provideCanvas(fromAny('canvas'))
      host.providePacks(undefined)
      host.publish()
      host.markReady()
      host.beginDocument()
      host.loadEnded()

      expect(runtimeJoined()).toEqual({ store: false, nodeTypeHooks: false })

      await host.load('v4')

      expect(runtimeJoined()).toEqual({ store: true, nodeTypeHooks: true })
    }
  )
})
