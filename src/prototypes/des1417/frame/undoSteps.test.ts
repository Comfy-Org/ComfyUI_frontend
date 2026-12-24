import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { describe, expect, it } from 'vitest'

import { withChange } from './undoSteps'

function state(
  nodes: Record<string, unknown>[],
  links: unknown[] = [],
): ComfyWorkflowJSON {
  return {
    version: 0.4,
    last_node_id: nodes.length,
    last_link_id: links.length,
    nodes,
    links,
  } as unknown as ComfyWorkflowJSON
}

describe('withChange', () => {
  it('repeats an edit without undoing what the person changed', () => {
    const before = state([
      { id: 1, pos: [0, 0], widgets_values: ['old'] },
      { id: 2, pos: [0, 0], widgets_values: [20] },
    ])
    const after = state([
      { id: 1, pos: [0, 0], widgets_values: ['new'] },
      { id: 2, pos: [0, 0], widgets_values: [20] },
    ])
    const person = state([
      { id: 1, pos: [50, 50], widgets_values: ['old'] },
      { id: 2, pos: [0, 0], widgets_values: [8] },
    ])

    expect(withChange(person, before, after).nodes).toEqual([
      { id: 1, pos: [50, 50], widgets_values: ['new'] },
      { id: 2, pos: [0, 0], widgets_values: [8] },
    ])
  })

  it('repeats added nodes, added links and removed links', () => {
    const before = state([{ id: 1 }], [[1, 1, 0, 1, 0, 'A']])
    const after = state([{ id: 1 }, { id: 2 }], [[2, 2, 0, 1, 0, 'A']])
    const person = state([{ id: 1 }], [[1, 1, 0, 1, 0, 'A']])

    const result = withChange(person, before, after)

    expect(result.nodes.map(({ id }) => id)).toEqual([1, 2])
    expect(result.links).toEqual([[2, 2, 0, 1, 0, 'A']])
  })

  it('does not bring back a node the person deleted', () => {
    const before = state([{ id: 1 }, { id: 2, mode: 0 }])
    const after = state([{ id: 1 }, { id: 2, mode: 4 }])

    expect(withChange(state([{ id: 1 }]), before, after).nodes).toEqual([
      { id: 1 },
    ])
  })
})
