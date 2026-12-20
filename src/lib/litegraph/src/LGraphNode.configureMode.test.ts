import { describe, expect, it } from 'vitest'

import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import type { ISerialisedNode } from './litegraph'
import { LGraph, LGraphNode } from './litegraph'

function configuredWithMode(mode: unknown) {
  const graph = new LGraph()
  const node = new LGraphNode('Test Node')
  graph.add(node)
  const info: Partial<ISerialisedNode> = { id: node.id, type: node.type }
  Reflect.set(info, 'mode', mode)
  node.configure(info as ISerialisedNode)
  return node
}

describe('LGraphNode.configure with a saved non-numeric mode', () => {
  it.for([
    ['0', LGraphEventMode.ALWAYS],
    ['2', LGraphEventMode.NEVER],
    ['4', LGraphEventMode.BYPASS],
    [' 4 ', LGraphEventMode.BYPASS],
  ] as const)('restores the numeric-string mode %j', ([saved, expected]) => {
    const node = configuredWithMode(saved)

    expect(node.mode).toBe(expected)
    expect(node.serialize().mode).toBe(expected)
  })

  it.for(['7', '-1', '1.5', '', 'SRC_OVER', 'Bypass'])(
    'drops the unrecoverable mode %j so the next save writes a number',
    (saved) => {
      const node = configuredWithMode(saved)

      expect(node.mode).toBe(LGraphEventMode.ALWAYS)
      expect(node.serialize().mode).toBe(LGraphEventMode.ALWAYS)
    },
  )

  it('still ignores a numeric string written at runtime', () => {
    const node = configuredWithMode(LGraphEventMode.NEVER)

    Reflect.set(node, 'mode', '4')

    expect(node.mode).toBe(LGraphEventMode.NEVER)
  })
})
