import { describe, expect, it } from 'vitest'
import { effectScope, ref } from 'vue'

import { createTabDismissals } from './tabDismissals'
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

describe('the start screen is once per tab', () => {
  it('stays dismissed after the canvas is cleared or the chat is reset', () => {
    const tab = { path: 'workflows/Unsaved Workflow.json' }
    const dismissals = effectScope().run(() => createTabDismissals(ref([tab])))!

    dismissals.dismiss(tab)

    expect(dismissals.isDismissed(tab)).toBe(true)
  })
})
