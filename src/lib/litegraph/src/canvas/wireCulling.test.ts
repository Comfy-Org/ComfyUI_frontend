import { describe, expect, it } from 'vitest'

import type { ReadOnlyRect } from '@comfyorg/shared-frontend-utils/geometry'
import { wireMayCross } from '@/lib/litegraph/src/canvas/wireCulling'

const VIEW: ReadOnlyRect = [0, 0, 1000, 800]

describe('wireMayCross', () => {
  it.for([
    {
      case: 'both nodes in view',
      origin: [100, 100, 200, 100],
      target: [500, 300, 200, 100],
      crosses: true
    },
    {
      case: 'both nodes off one side',
      origin: [2000, 100, 200, 100],
      target: [2500, 300, 200, 100],
      crosses: false
    },
    {
      case: 'nodes on either side of the view',
      origin: [-900, 300, 200, 100],
      target: [1900, 300, 200, 100],
      crosses: true
    },
    {
      case: 'nodes above and below the view',
      origin: [400, -900, 200, 100],
      target: [400, 1900, 200, 100],
      crosses: true
    },
    {
      case: 'a slot overhanging toward the view',
      origin: [1030, 100, 200, 100],
      target: [1500, 100, 200, 100],
      crosses: true
    },
    {
      case: 'a node not measured yet',
      origin: [0, 0, 0, 0],
      target: [2500, 300, 200, 100],
      crosses: true
    }
  ] as const)('$case: $crosses', ({ origin, target, crosses }) => {
    expect(wireMayCross(VIEW, origin, target)).toBe(crosses)
  })
})
