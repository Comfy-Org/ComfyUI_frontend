import type { LGraphNode } from '@comfyorg/graph-model/entityRegistry'
import type {
  INodeInputSlot,
  INodeOutputSlot,
  InputSlotRecord,
  OutputSlotRecord,
  SlotDescriptor,
  SlotRecord,
} from '@comfyorg/graph-model/slots'
import { toRaw } from 'vue'

import { NodeInputSlot } from '@/lib/litegraph/src/node/NodeInputSlot'
import { NodeOutputSlot } from '@/lib/litegraph/src/node/NodeOutputSlot'

import type { NodeSlot } from './NodeSlot'
import { slotAdapters } from './slotDescriptorState'

const assignedInputViews = new WeakMap<
  INodeInputSlot[],
  WeakMap<INodeInputSlot, INodeInputSlot>
>()

export function createInputSlotView(
  node: LGraphNode,
  inputs: InputSlotRecord[],
): INodeInputSlot[] {
  const assignedViews = new WeakMap<INodeInputSlot, INodeInputSlot>()
  const view = createSlotView(node, inputs, NodeInputSlot, assignedViews)
  assignedInputViews.set(view, assignedViews)
  return view
}

export function createOutputSlotView(
  node: LGraphNode,
  outputs: OutputSlotRecord[],
): INodeOutputSlot[] {
  return createSlotView(node, outputs, NodeOutputSlot)
}

function createSlotView(
  node: LGraphNode,
  descriptors: SlotRecord[],
  Slot: new (
    slot: SlotDescriptor,
    node: LGraphNode,
    descriptor?: SlotRecord,
  ) => NodeSlot,
  assignedViews?: WeakMap<INodeInputSlot, INodeInputSlot>,
): SlotDescriptor[] {
  function adapter(value: SlotRecord | undefined): unknown {
    if (!isSlot(value) || value instanceof Slot) return value
    return slotAdapters.get(toRaw(value)) ?? new Slot(value, node, value)
  }

  function descriptor(property: string | symbol, value: unknown): unknown {
    if (!isArrayIndex(property) || !isSlot(value)) return value
    const slot = value instanceof Slot ? value : new Slot(value, node)
    assignedViews?.set(value, slot)
    return slot._state
  }

  function indexedAttributes(
    property: string | symbol,
    attributes: PropertyDescriptor,
  ): PropertyDescriptor {
    if ('value' in attributes)
      return { ...attributes, value: descriptor(property, attributes.value) }
    const { get } = attributes
    if (!isArrayIndex(property) || !get) return attributes
    return {
      ...attributes,
      get(this: unknown) {
        const value: unknown = Reflect.apply(get, this, [])
        return value instanceof Slot ? value._state : value
      },
    }
  }

  return new Proxy(descriptors, {
    get(target, property, receiver) {
      if (!Object.hasOwn(target, property) && property in Array.prototype)
        return Reflect.get(Array.prototype, property, receiver)
      if (!isArrayIndex(property))
        return Reflect.get(target, property, receiver)
      return adapter(Reflect.get(target, property, receiver))
    },
    set(target, property, value: unknown) {
      return Reflect.set(target, property, descriptor(property, value))
    },
    defineProperty(target, property, attributes) {
      if (
        isArrayIndex(property) &&
        (attributes.configurable === false ||
          (!Object.hasOwn(target, property) && !attributes.configurable))
      )
        return false
      return Reflect.defineProperty(
        target,
        property,
        indexedAttributes(property, attributes),
      )
    },
    preventExtensions() {
      return false
    },
    getOwnPropertyDescriptor(target, property) {
      const descriptor = Reflect.getOwnPropertyDescriptor(target, property)
      if (descriptor && isArrayIndex(property) && 'value' in descriptor)
        return { ...descriptor, value: adapter(target[Number(property)]) }
      return descriptor
    },
  })
}

export function resolveInputSlotView(
  inputs: INodeInputSlot[],
  input: INodeInputSlot,
): INodeInputSlot {
  return assignedInputViews.get(inputs)?.get(input) ?? input
}

function isArrayIndex(property: string | symbol): property is string {
  if (typeof property !== 'string') return false
  const index = Number(property)
  return (
    Number.isInteger(index) &&
    index >= 0 &&
    index < 2 ** 32 - 1 &&
    String(index) === property
  )
}

function isSlot(value: unknown): value is SlotDescriptor {
  return (
    value !== null &&
    typeof value === 'object' &&
    'name' in value &&
    'type' in value
  )
}
