import { describe, expect, it, vi } from 'vitest'

import { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { createTestRootGraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { app } from '@/scripts/app'
import { setPreviewDisplay } from '@/systems/nodePreviewSystem'
import type { PreviewDisplay } from '@/systems/nodePreviewSystem'

import { previewDisplayChoices } from './previewDisplayChoices'

vi.mock(import('@/scripts/app'))

describe(previewDisplayChoices, () => {
  it.for<{ chosen: PreviewDisplay; choices: string[] }>([
    { chosen: 'auto', choices: [] },
    { chosen: 'shown', choices: ['previewHidden', 'previewAuto'] },
  ])(
    'offers $choices on a node without previews whose saved display is $chosen',
    ({ chosen, choices }) => {
      const rootGraph = createTestRootGraph()
      const node = new LGraphNode('SaveAnimatedWEBP', 'SaveAnimatedWEBP')
      rootGraph.add(node)
      Object.assign(app, { rootGraph })
      setPreviewDisplay(node, chosen)

      expect(previewDisplayChoices(node).map(({ id }) => id)).toEqual(choices)
    },
  )
})
