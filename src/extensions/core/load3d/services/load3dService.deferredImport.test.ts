import { fromPartial } from '@total-typescript/shoehorn'
import { expect, it, onTestFinished, vi } from 'vitest'

import type Load3d from '@comfyorg/viewport3d/load3d/Load3d'
import { nodeToLoad3dMap } from '@/extensions/core/load3d/load3dInstances'
import { useLoad3dService } from '@/extensions/core/load3d/services/load3dService'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'

vi.mock(import('three'), () => {
  throw new Error('Instance lookup must not load THREE')
})

vi.mock(import('@/extensions/core/load3d/composables/useLoad3d'), () => {
  throw new Error('Instance lookup must not load the node viewport')
})

vi.mock(import('@/extensions/core/load3d/composables/useLoad3dViewer'), () => {
  throw new Error('Instance lookup must not load the dialog viewport')
})

it('looks up an instance without loading viewer modules', () => {
  const node = fromPartial<LGraphNode>({})
  const viewer = fromPartial<Load3d>({})
  const service = useLoad3dService()
  onTestFinished(() => {
    nodeToLoad3dMap.delete(node)
  })

  expect(service.getLoad3d(node)).toBeNull()

  nodeToLoad3dMap.set(node, viewer)

  expect(service.getLoad3d(node)).toBe(viewer)
})
