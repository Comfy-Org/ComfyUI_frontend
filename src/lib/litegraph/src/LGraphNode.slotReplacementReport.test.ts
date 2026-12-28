import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { expect, it } from 'vitest'

import { LGraphNode } from './litegraph'

it('reports refused slot replacements once per page across assignment and configure', () => {
  const node = new LGraphNode('Node')
  node.addInput('kept', 'INT')
  node.addOutput('kept', 'INT')

  node.outputs = [fromPartial({ name: 'invalid' })]
  node.inputs = [fromPartial({ name: 'invalid' })]
  node.configure(fromPartial({ outputs: [{ name: 'invalid' }] }))

  expect(reportError).toHaveBeenCalledExactlyOnceWith(
    new TypeError('Slot array replacement refused an entry'),
    expect.objectContaining({
      errorType: 'failure_replacing_node_slots',
      level: 'warning',
      tags: { field: 'outputs' },
    }),
  )
  expect(node.inputs.map((input) => input.name)).toEqual(['kept'])
  expect(node.outputs.map((output) => output.name)).toEqual(['kept'])
})
