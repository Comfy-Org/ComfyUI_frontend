import { describe, expect, it } from 'vitest'

import { isTabInUse } from './tabUse'

const ownGraph = { id: 'own' }
const otherGraph = { id: 'other' }

describe('isTabInUse', () => {
  it.for([
    {
      case: 'its own graph has nodes',
      shown: ownGraph,
      nodes: 1,
      inUse: true
    },
    {
      case: 'the canvas still shows the previous tab',
      shown: otherGraph,
      nodes: 3,
      inUse: false
    },
    { case: 'its graph is empty', shown: ownGraph, nodes: 0, inUse: false }
  ])('is $inUse when $case', ({ shown, nodes, inUse }) => {
    expect(
      isTabInUse({ tabGraph: ownGraph, canvasGraph: shown, nodeCount: nodes })
    ).toBe(inUse)
  })
})
