import {
  getInputSlotRecords,
  getOutputSlotRecords,
} from '@comfyorg/graph-model/slotMembership'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, describe, expect, it } from 'vitest'
import { toRaw } from 'vue'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { NodeInputSlot } from '@/lib/litegraph/src/node/NodeInputSlot'
import { NodeOutputSlot } from '@/lib/litegraph/src/node/NodeOutputSlot'

describe('slot identity', () => {
  it('preserves a transferred input and its owner', () => {
    const source = new LGraphNode('Source')
    const target = new LGraphNode('Target')
    source.addInput('slot', 'INT')

    target.inputs.push(source.inputs[0])

    const targetSlot = target.inputs[0]
    const sourceSlot = source.inputs[0]
    expect(targetSlot).toBeInstanceOf(NodeInputSlot)
    expect(sourceSlot).toBeInstanceOf(NodeInputSlot)
    assert.instanceOf(targetSlot, NodeInputSlot, 'Expected slot')
    assert.instanceOf(sourceSlot, NodeInputSlot, 'Expected slot')
    expect(targetSlot).toBe(sourceSlot)
    expect(targetSlot.node).toBe(source)
    expect(sourceSlot.node).toBe(source)
  })

  it('preserves a transferred output and its owner', () => {
    const source = new LGraphNode('Source')
    const target = new LGraphNode('Target')
    source.addOutput('slot', 'INT')

    target.outputs.push(source.outputs[0])

    const targetSlot = target.outputs[0]
    const sourceSlot = source.outputs[0]
    expect(targetSlot).toBeInstanceOf(NodeOutputSlot)
    expect(sourceSlot).toBeInstanceOf(NodeOutputSlot)
    assert.instanceOf(targetSlot, NodeOutputSlot, 'Expected slot')
    assert.instanceOf(sourceSlot, NodeOutputSlot, 'Expected slot')
    expect(targetSlot).toBe(sourceSlot)
    expect(targetSlot.node).toBe(source)
    expect(sourceSlot.node).toBe(source)
  })

  it('upgrades extension-assigned inputs when they are written', () => {
    const node = new LGraphNode('Node')
    const input = {
      name: 'input',
      type: 'INT',
      link: null,
      boundingRect: new Float64Array(4),
    }

    node.inputs = [input]

    expect(node.inputs[0]).toBeInstanceOf(NodeInputSlot)
    expect(
      Object.getPrototypeOf(toRaw(getInputSlotRecords(node._state.slots)[0])),
    ).toBe(Object.prototype)
    getInputSlotRecords(node._state.slots)[0].label = 'Stored input'
    expect(node.inputs[0].label).toBe('Stored input')
    node.inputs[0].type = 'FLOAT'
    expect(getInputSlotRecords(node._state.slots)[0].type).toBe('FLOAT')
  })

  it('upgrades extension-assigned outputs when they are written', () => {
    const node = new LGraphNode('Node')
    const output = {
      name: 'output',
      type: 'INT',
      links: [],
      boundingRect: new Float64Array(4),
    }

    node.outputs = [output]

    expect(node.outputs[0]).toBeInstanceOf(NodeOutputSlot)
    expect(
      Object.getPrototypeOf(toRaw(getOutputSlotRecords(node._state.slots)[0])),
    ).toBe(Object.prototype)
    getOutputSlotRecords(node._state.slots)[0].label = 'Stored output'
    expect(node.outputs[0].label).toBe('Stored output')
    node.outputs[0].type = 'FLOAT'
    expect(getOutputSlotRecords(node._state.slots)[0].type).toBe('FLOAT')
  })

  it('keeps deleted metadata bound to the stored descriptor', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Node')
    graph.add(node)
    const output = node.addOutput('output', 'INT')

    output.widget = { name: 'first' }
    delete output.widget
    expect(node.serialize().outputs![0].widget).toBeUndefined()

    output.widget = { name: 'second' }
    expect(node.serialize().outputs![0].widget).toEqual({ name: 'second' })
  })

  it('preserves native indexOf behavior for arbitrary values', () => {
    const node = new LGraphNode('Node')
    node.addInput('slot', 'INT')
    const slot = node.inputs[0]

    expect(Reflect.apply(node.inputs.indexOf, node.inputs, [null])).toBe(-1)
    expect(Reflect.apply(node.inputs.indexOf, node.inputs, ['slot'])).toBe(-1)
    expect(node.inputs.indexOf(slot)).toBe(0)
  })

  it.for([
    { direction: 'inputs', ids: 'inputIds' },
    { direction: 'outputs', ids: 'outputIds' },
  ] as const)(
    'keeps retained $direction bound to the same record across removal and reattachment',
    ({ direction, ids }) => {
      const graph = new LGraph()
      const node = new LGraphNode('Node')
      node.addInput('input', 'INT')
      node.addOutput('output', 'FLOAT')
      const slots = node[direction]
      const retained = slots[0]
      graph.add(node)
      const record = node._state.slots.records[node._state.slots[ids][0]]

      graph.remove(node)
      retained.label = 'While detached'
      graph.add(node)

      expect(node._state.slots.records[node._state.slots[ids][0]]).toBe(record)
      expect(record.label).toBe('While detached')
      expect(node[direction][0]).toBe(retained)
      expect(Object.getPrototypeOf(toRaw(record))).toBe(Object.prototype)
      expect(record).not.toHaveProperty('node')
      expect(record).not.toHaveProperty('_node')
    },
  )

  it('keeps a transferred slot usable after its original graph is cleared', () => {
    const original = new LGraph()
    const destination = new LGraph()
    const source = new LGraphNode('Source')
    const target = new LGraphNode('Target')
    const input = source.addInput('shared', 'INT')
    original.add(source)
    destination.add(target)
    target.inputs.push(input)

    original.clear()
    input.label = 'After clear'

    expect(target.inputs[0]).toBe(input)
    assert.instanceOf(input, NodeInputSlot)
    expect(input.node).toBe(source)
    expect(getInputSlotRecords(target._state.slots)[0].label).toBe(
      'After clear',
    )
  })

  it('preserves surviving and removed references through native array edits', () => {
    const node = new LGraphNode('Node')
    const first = node.addInput('first', 'INT')
    const second = node.addInput('second', 'FLOAT')
    const last = node.addInput('last', 'STRING')
    const inputs = node.inputs

    inputs.reverse()
    const removed = inputs.splice(1, 1)
    removed[0].label = 'Removed'
    inputs.length = 1
    node.inputs = [first, ...inputs, second]

    expect(node.inputs).toBe(inputs)
    expect([...inputs]).toEqual([first, last, second])
    expect(inputs.map((input) => input.label)).toEqual([
      undefined,
      undefined,
      'Removed',
    ])
    expect(
      getInputSlotRecords(node._state.slots).map((input) => input.name),
    ).toEqual(['first', 'last', 'second'])
  })

  it('keeps holes when a sparse array replaces the inputs', () => {
    const node = new LGraphNode('Node')
    node.addInput('replaced', 'INT')
    const kept = new LGraphNode('Source').addInput('kept', 'FLOAT')
    const sparse: INodeInputSlot[] = []
    sparse[1] = kept

    node.inputs = sparse

    expect(node.inputs).toHaveLength(2)
    expect(0 in node.inputs).toBe(false)
    expect(node.inputs[1].name).toBe('kept')
  })

  it('keeps holes when a sparse outputs view is reassigned to itself', () => {
    const node = new LGraphNode('Node')
    node.addOutput('removed', 'INT')
    const kept = node.addOutput('kept', 'FLOAT')
    delete node.outputs[0]

    node.outputs = node.outputs

    expect(node.outputs).toHaveLength(2)
    expect(0 in node.outputs).toBe(false)
    expect(node.outputs[1]).toBe(kept)
  })

  it('projects indexed reflection and rejects pinning a projected value', () => {
    const node = new LGraphNode('Node')
    const input = node.addInput('input', 'INT')

    expect(Object.getOwnPropertyDescriptor(node.inputs, '0')?.value).toBe(input)
    expect({ ...node.inputs[0] }).toMatchObject({ name: 'input', type: 'INT' })
    expect(
      Reflect.defineProperty(node.inputs, '0', { configurable: false }),
    ).toBe(false)
    expect(Reflect.preventExtensions(node.inputs)).toBe(false)
    expect(node.inputs[0]).toBe(input)
    expect(Object.isExtensible(node.inputs)).toBe(true)
    const marker = Symbol('extension metadata')
    expect(
      Reflect.defineProperty(node.inputs, marker, { value: 'metadata' }),
    ).toBe(true)
    expect(Reflect.get(node.inputs, marker)).toBe('metadata')
    expect(Reflect.ownKeys(node.inputs)).toContain(marker)
    expect(
      Reflect.defineProperty(node.inputs, 'first', {
        get(this: INodeInputSlot[]) {
          return this[0]
        },
        set(this: INodeInputSlot[], value: INodeInputSlot) {
          this[0] = value
        },
      }),
    ).toBe(true)
    expect(Reflect.get(node.inputs, 'first')).toBe(input)
    expect(Reflect.set(node.inputs, 'first', input)).toBe(true)
    expect(node.inputs[0]).toBe(input)
    expect(
      Reflect.defineProperty(node.inputs, 'length', { writable: false }),
    ).toBe(true)
    expect(
      Object.getOwnPropertyDescriptor(node.inputs, 'length'),
    ).toMatchObject({
      value: 1,
      writable: false,
    })
    expect(Reflect.set(node.inputs, 'length', 0)).toBe(false)
    expect(node.inputs[0]).toBe(input)
  })

  it('returns the adapter an indexed accessor yields', () => {
    const node = new LGraphNode('Node')
    const retained = node.addInput('input', 'INT')

    Object.defineProperty(node.inputs, '0', {
      configurable: true,
      get: () => retained,
    })

    expect(node.inputs[0]).toBe(retained)
    expect(node.inputs.indexOf(retained)).toBe(0)
  })

  it('reflects an indexed accessor and writes through its setter with the slot list as receiver', () => {
    const node = new LGraphNode('Node')
    const retained = node.addInput('input', 'INT')
    const inputs = node.inputs
    const writes: unknown[] = []
    function get() {
      return retained
    }

    Object.defineProperty(inputs, '0', {
      configurable: true,
      get,
      set(this: unknown, value: unknown) {
        writes.push(this === inputs, value)
      },
    })
    inputs[0] = retained

    expect(Object.getOwnPropertyDescriptor(inputs, '0')?.get).toBe(get)
    expect(writes).toEqual([true, retained])
    expect(inputs[0]).toBe(retained)
  })

  it('registers and serializes the slot an indexed accessor setter swaps in', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Node')
    const original = node.addInput('original', 'INT')
    graph.add(node)
    const swapped = new LGraphNode('Source').addInput('swapped', 'FLOAT')
    let current: INodeInputSlot = original
    Object.defineProperty(node.inputs, '0', {
      configurable: true,
      get: () => current,
      set: (value: INodeInputSlot) => {
        current = value
      },
    })

    node.inputs[0] = swapped

    expect(node.inputs[0]).toBe(swapped)
    expect(
      getInputSlotRecords(node._state.slots).map((input) => input.name),
    ).toEqual(['swapped'])
    expect(node.serialize().inputs?.map((input) => input.name)).toEqual([
      'swapped',
    ])
  })

  it('restores the previous slot when an indexed accessor setter throws after swapping', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Node')
    const original = node.addInput('original', 'INT')
    graph.add(node)
    const swapped = new LGraphNode('Source').addInput('swapped', 'FLOAT')
    const setterFailure = new RangeError('setter failed')
    let current: INodeInputSlot = original
    Object.defineProperty(node.inputs, '0', {
      configurable: true,
      get: () => current,
      set: (value: INodeInputSlot) => {
        current = value
        throw setterFailure
      },
    })

    expect(() => {
      node.inputs[0] = swapped
    }).toThrow(expect.toSatisfy((error: unknown) => error === setterFailure))

    expect(reportError).toHaveBeenCalledExactlyOnceWith(
      setterFailure,
      expect.objectContaining({ errorType: 'failure_restoring_slot_accessor' }),
    )
    expect(node.inputs[0]).toBe(original)
    expect(node.serialize().inputs?.map((input) => input.name)).toEqual([
      'original',
    ])
  })

  it('restores the previous slot when the read after an indexed accessor write throws', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Node')
    const original = node.addInput('original', 'INT')
    graph.add(node)
    const swapped = new LGraphNode('Source').addInput('swapped', 'FLOAT')
    const readFailure = new RangeError('read failed')
    let current: INodeInputSlot = original
    Object.defineProperty(node.inputs, '0', {
      configurable: true,
      get: () => {
        if (current === swapped) throw readFailure
        return current
      },
      set: (value: INodeInputSlot) => {
        current = value
      },
    })

    expect(() => {
      node.inputs[0] = swapped
    }).toThrow(expect.toSatisfy((error: unknown) => error === readFailure))

    expect(node.inputs[0]).toBe(original)
    expect(node.serialize().inputs?.map((input) => input.name)).toEqual([
      'original',
    ])
  })

  it('rolls back an indexed accessor setter that swaps in a colliding record', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Node')
    const original = node.addInput('original', 'INT')
    graph.add(node)
    assert(original instanceof NodeInputSlot)
    const collidingRecord = { ...original._state, id: original._state.id }
    const colliding = new NodeInputSlot(
      { name: 'colliding', type: 'INT' },
      new LGraphNode('Source'),
      collidingRecord,
    )
    let current: INodeInputSlot = original
    Object.defineProperty(node.inputs, '0', {
      configurable: true,
      get: () => current,
      set: (value: INodeInputSlot) => {
        current = value
      },
    })

    expect(Reflect.set(node.inputs, '0', colliding)).toBe(false)

    expect(node.inputs[0]).toBe(original)
    expect(
      getInputSlotRecords(node._state.slots).map((input) => input.name),
    ).toEqual(['original'])
  })

  it('calls an indexed accessor with the slot list as its receiver', () => {
    const node = new LGraphNode('Node')
    const retained = node.addInput('input', 'INT')
    const inputs = node.inputs

    Object.defineProperty(inputs, '0', {
      configurable: true,
      get(this: unknown) {
        return this === inputs ? retained : undefined
      },
    })

    expect(node.inputs[0]).toBe(retained)
  })
})

describe('indexed slot descriptor assignment', () => {
  it('keeps a string-array slot type', () => {
    const node = new LGraphNode('Node')

    expect(
      Reflect.set(node.outputs, '0', { name: 'out', type: ['INT', 'FLOAT'] }),
    ).toBe(true)

    expect(node.outputs[0].type).toEqual(['INT', 'FLOAT'])
  })

  it.for([
    { invalid: 'a missing type', value: { name: 'out' } },
    { invalid: 'a non-string name', value: { name: 7, type: 'INT' } },
    {
      invalid: 'a non-string array type member',
      value: { name: 'out', type: ['INT', 1] },
    },
  ])('refuses a descriptor with $invalid', ({ value }) => {
    const node = new LGraphNode('Node')

    expect(Reflect.set(node.outputs, '0', value)).toBe(false)

    expect(node.outputs).toHaveLength(0)
  })

  it('keeps the existing outputs when a replacement has an invalid entry', () => {
    const node = new LGraphNode('Node')
    const first = node.addOutput('first', 'INT')
    const second = node.addOutput('second', 'FLOAT')
    const replacement = new LGraphNode('Source').addOutput('valid', 'INT')

    node.outputs = [replacement, fromPartial({ name: 'invalid' })]

    const outputs = [...node.outputs]
    expect(outputs).toHaveLength(2)
    expect(outputs[0]).toBe(first)
    expect(outputs[1]).toBe(second)
    expect(
      getOutputSlotRecords(node._state.slots).map((output) => output.name),
    ).toEqual(['first', 'second'])
  })

  it('keeps the existing outputs when building a replacement slot throws', () => {
    const node = new LGraphNode('Node')
    const first = node.addOutput('first', 'INT')
    const unreadable = new RangeError('unreadable name')

    expect(() => {
      node.outputs = [
        fromPartial({
          type: 'INT',
          get name(): string {
            throw unreadable
          },
        }),
      ]
    }).toThrow(expect.toSatisfy((error: unknown) => error === unreadable))

    expect(node.outputs).toHaveLength(1)
    expect(node.outputs[0]).toBe(first)
  })

  it('keeps the existing outputs when configure meets an invalid descriptor', () => {
    const node = new LGraphNode('Node')
    const first = node.addOutput('first', 'INT')
    const second = node.addOutput('second', 'FLOAT')

    node.configure(
      fromPartial({
        outputs: [{ name: 'renamed', type: 'STRING' }, { name: 'invalid' }],
      }),
    )

    const outputs = [...node.outputs]
    expect(outputs).toHaveLength(2)
    expect(outputs[0]).toBe(first)
    expect(outputs[1]).toBe(second)
    expect(outputs.map((output) => output.type)).toEqual(['INT', 'FLOAT'])
  })

  it('reserializes a nameless configured output with an empty name', () => {
    const graph = new LGraph()
    const node = new LGraphNode('Node')
    graph.add(node)
    node.addOutput('out', 'FLOAT')

    node.configure(fromPartial({ outputs: [{ type: 'INT' }] }))

    expect(node.serialize().outputs).toEqual([
      { name: '', type: 'INT', links: null },
    ])
  })
})
