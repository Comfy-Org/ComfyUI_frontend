import { describe, expect, it, onTestFinished } from 'vitest'

import { createComfyExtApiHost } from '@/platform/extApi/hostAdapter'
import { createExtensionRuntime } from '@/platform/extApi/runtime'
import type { BackendService } from '@/platform/extApi/types'
import { api } from '@/scripts/api'

function serverSends(flags: Record<string, unknown>) {
  api.serverFeatureFlags.value = flags
  api.serverFeatureFlagsSettled.value = true
  onTestFinished(() => {
    api.serverFeatureFlags.value = {}
    api.serverFeatureFlagsSettled.value = false
  })
}

function packBackend(): BackendService {
  const runtime = createExtensionRuntime(createComfyExtApiHost())
  onTestFinished(() => runtime.dispose())
  return runtime.packContext('backend-pack').backend
}

describe('ctx.backend on the host adapter', () => {
  it('resolves the node API version the server sends', async () => {
    serverSends({ node_api: { v4: '4.0.0' } })

    await expect(packBackend().getApiVersion()).resolves.toBe('4.0.0')
  })

  it('resolves no version from a server without the node API', async () => {
    serverSends({ other: true })

    await expect(packBackend().getApiVersion()).resolves.toBeUndefined()
  })

  it('has a feature the server lists, and no other', async () => {
    serverSends({ node_api: { v4: '4.0.1', v4_features: ['batch_edits'] } })
    const backend = packBackend()

    await expect(backend.hasFeature('batch_edits')).resolves.toBe(true)
    await expect(backend.hasFeature('other_feature')).resolves.toBe(false)
  })

  it.for([
    { name: 'no feature list', flags: { node_api: { v4: '4.0.0' } } },
    { name: 'no node_api', flags: {} },
    {
      name: 'a feature list that is not a list',
      flags: { node_api: { v4: '4.0.0', v4_features: 'batch_edits' } }
    }
  ])('has no feature from a server with $name', async ({ flags }) => {
    serverSends(flags)

    await expect(packBackend().hasFeature('batch_edits')).resolves.toBe(false)
  })
})
