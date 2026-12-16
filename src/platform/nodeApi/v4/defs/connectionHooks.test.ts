import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import {
  assert,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'

import { LGraph, LGraphNode, LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import { NodeSlotType } from '@comfyorg/graph-model/globalEnums'

import { useToast } from '@/components/ui/toast/toastStore'
import { nodeEdits } from '@/platform/nodeApi/shared/edits'
import type { DispatchResult } from '@/platform/extApi/types'
import { idOf } from '@/platform/nodeApi/shared/identities'
import { createComfyApi } from '@/platform/nodeApi/v4/comfyApi'
import type { ComfyApiHost } from '@/platform/nodeApi/v4/comfyApi'
import type {
  ComfyHandles,
  ConnectCandidate,
  ConnectionChangeEvent,
  DefRegistry,
  DraggedFile,
  NodeDefBuilder,
  PackHandle,
  NodeHandle,
  PropertyChangeEvent,
  PropertyValidation
} from '@/platform/nodeApi/v4/types'
import { createTestSubgraph } from '@/lib/litegraph/src/subgraph/__fixtures__/subgraphHelpers'
import { hostNodeDef, registerHostType } from './__fixtures__/hostNodeTypes'
import { registerTestPack } from '@/platform/nodeApi/v4/__tests__/testPack'
import { dragEvent, fileOf } from '@/platform/nodeApi/v4/__tests__/dragEvents'

const TYPE = 'Pack/Probe'

describe('connection, property and pointer hooks', () => {
  let graph: LGraph
  let defs: DefRegistry
  let comfy: ComfyHandles
  let host: ComfyApiHost

  let packId: PackHandle

  beforeEach(() => {
    graph = new LGraph()
    const api = createComfyApi({ getGraph: () => graph })
    packId = registerTestPack(api)
    comfy = api.comfy
    defs = comfy.defs
    host = api.host
    registerHostType(host.nodeTypeHooks, hostNodeDef(TYPE))
  })

  function extend(apply: (builder: NodeDefBuilder) => void) {
    const stop = defs.extend(packId, TYPE, apply)
    onTestFinished(stop)
    return stop
  }

  function probe(slots: { inputs?: string[]; outputs?: string[] } = {}) {
    const node = LiteGraph.createNode(TYPE)
    assert(node)
    for (const name of slots.inputs ?? []) node.addInput(name, '*')
    for (const name of slots.outputs ?? []) node.addOutput(name, '*')
    graph.add(node)
    return node
  }

  function source() {
    const node = new LGraphNode('Source')
    node.addOutput('out', '*')
    graph.add(node)
    return node
  }

  describe('onConnectionsChanged', () => {
    function heard() {
      const events: ConnectionChangeEvent[] = []
      extend((builder) =>
        builder.onConnectionsChanged((_, event) => events.push(event))
      )
      return events
    }

    it('names the input that was connected and the node at the other end', () => {
      const events = heard()
      const target = probe({ inputs: ['a', 'b'] })
      const from = source()

      from.connect(0, target, 1)

      expect(events).toEqual([
        {
          side: 'input',
          index: 1,
          name: 'b',
          connected: true,
          peerNodeId: String(from.id),
          peerIndex: 0
        }
      ])
      expect(Object.isFrozen(events[0])).toBe(true)
    })

    it('names the output that was connected and the node it feeds', () => {
      const events = heard()
      const from = probe({ outputs: ['first', 'second'] })
      const target = new LGraphNode('Target')
      target.addInput('in', '*')
      graph.add(target)

      from.connect(1, target, 0)

      expect(events).toEqual([
        {
          side: 'output',
          index: 1,
          name: 'second',
          connected: true,
          peerNodeId: String(target.id),
          peerIndex: 0
        }
      ])
    })

    it('names no other end when the host reports a change without a link', () => {
      const events = heard()
      const node = probe({ inputs: ['a'] })

      node.onConnectionsChange?.(
        NodeSlotType.INPUT,
        0,
        false,
        null,
        node.inputs[0]
      )

      expect(events).toEqual([
        expect.objectContaining({
          name: 'a',
          peerNodeId: undefined,
          peerIndex: undefined
        })
      ])
    })

    it.for([
      { name: 'a middle input', removed: 1, expected: 'b' },
      { name: 'the last input', removed: 2, expected: 'c' }
    ])(
      'names $name that was removed with its link, not the slot that took its place',
      ({ removed, expected }) => {
        const events = heard()
        const target = probe({ inputs: ['a', 'b', 'c'] })
        source().connect(0, target, removed)
        events.length = 0

        target.removeInput(removed)

        expect(events).toEqual([
          expect.objectContaining({
            side: 'input',
            index: removed,
            name: expected,
            connected: false
          })
        ])
      }
    )
  })

  describe('canConnect', () => {
    it('refuses a link when a hook returns false, and says which slot and what is at the other end', () => {
      const events: ConnectCandidate[] = []
      extend((builder) =>
        builder.canConnect((_, event) => {
          events.push(event)
          return false
        })
      )
      const target = probe({ inputs: ['a', 'b'] })
      const from = source()

      const link = from.connect(0, target, 1)

      expect(link).toBeNull()
      expect(events).toEqual([
        {
          side: 'input',
          index: 1,
          peerNodeId: String(from.id),
          peerIndex: 0,
          peerType: '*'
        }
      ])
      expect(Object.isFrozen(events[0])).toBe(true)
    })

    it('asks about the output side too', () => {
      const events: ConnectCandidate[] = []
      extend((builder) =>
        builder.canConnect((_, event) => {
          events.push(event)
          return true
        })
      )
      const from = probe({ outputs: ['out'] })
      const target = new LGraphNode('Target')
      target.addInput('in', '*')
      graph.add(target)

      const link = from.connect(0, target, 0)

      expect(link).not.toBeNull()
      expect(events).toEqual([
        {
          side: 'output',
          index: 0,
          peerNodeId: String(target.id),
          peerIndex: 0,
          peerType: '*'
        }
      ])
    })

    it("names no peer node for a subgraph's own input, which is no node", () => {
      const events: ConnectCandidate[] = []
      extend((builder) =>
        builder.canConnect((_, event) => {
          events.push(event)
          return true
        })
      )
      const subgraph = createTestSubgraph({
        rootGraph: graph,
        inputs: [{ name: 'text', type: 'STRING' }]
      })
      graph.subgraphs.set(subgraph.id, subgraph)
      const node = LiteGraph.createNode(TYPE)
      assert(node)
      node.addInput('text', 'STRING')
      subgraph.add(node)

      subgraph.inputs[0].connect(node.inputs[0], node)

      expect(events).toEqual([
        {
          side: 'input',
          index: 0,
          peerNodeId: undefined,
          peerIndex: undefined,
          peerType: 'STRING'
        }
      ])
    })

    describe('ports of V1 vetoes that read the peer', () => {
      function scopeOf(graphId: string) {
        return [comfy.graph.root(), ...comfy.graph.subgraphs()].find(
          (scope) => scope?.id === graphId
        )
      }

      function backendNode(comfyClass: string, inputType: string) {
        const node = new LGraphNode(comfyClass)
        node.comfyClass = comfyClass
        node.addInput('value', inputType)
        graph.add(node)
        return node
      }

      it("cg-use-everywhere's Combo Clone links only to a COMBO input or an Everywhere node", () => {
        const isEverywhereNode = (comfyClass: string | undefined) =>
          !!comfyClass &&
          (comfyClass.startsWith('Anything Everywhere') ||
            comfyClass === 'Seed Everywhere' ||
            comfyClass === 'Prompts Everywhere')
        registerHostType(host.nodeTypeHooks, hostNodeDef('Combo Clone'))
        onTestFinished(
          defs.extend(packId, 'Combo Clone', (builder) =>
            builder.canConnect((node, event) => {
              if (event.side !== 'output') return true
              const peer =
                event.peerNodeId === undefined
                  ? undefined
                  : scopeOf(node.graphId)?.node(event.peerNodeId)
              return (
                event.peerType === 'COMBO' || isEverywhereNode(peer?.comfyClass)
              )
            })
          )
        )
        const clone = LiteGraph.createNode('Combo Clone')
        assert(clone)
        clone.addOutput('combo', '*')
        graph.add(clone)

        const toCombo = clone.connect(0, backendNode('Sampler', 'COMBO'), 0)
        const toInt = clone.connect(0, backendNode('Sampler', 'INT'), 0)
        const toEverywhere = clone.connect(
          0,
          backendNode('Anything Everywhere3', '*'),
          0
        )

        expect(toCombo).not.toBeNull()
        expect(toInt).toBeNull()
        expect(toEverywhere).not.toBeNull()
      })

      it("pixaroma's Text Pixaroma takes a link only from its subgraph's own input", () => {
        const asked = vi.fn()
        extend((builder) =>
          builder.canConnect((_, event) => {
            asked(event.peerNodeId)
            return event.side !== 'input' || event.peerNodeId === undefined
          })
        )
        const subgraph = createTestSubgraph({
          rootGraph: graph,
          inputs: [{ name: 'text', type: 'STRING' }]
        })
        graph.subgraphs.set(subgraph.id, subgraph)
        const text = LiteGraph.createNode(TYPE)
        assert(text)
        text.addInput('text', 'STRING')
        text.addInput('suffix', 'STRING')
        subgraph.add(text)
        const typed = new LGraphNode('Typed')
        typed.addOutput('text', 'STRING')
        subgraph.add(typed)

        const fromSubgraph = subgraph.inputs[0].connect(text.inputs[0], text)
        const fromNode = typed.connect(0, text, 1)

        expect(fromSubgraph).toBeDefined()
        expect(fromNode).toBeNull()
        expect(asked.mock.calls).toEqual([[undefined], [String(typed.id)]])
      })
    })

    it('refuses an edit the hook makes: it only answers, and the failed hook refuses nothing', () => {
      extend((builder) =>
        builder.canConnect((node) => {
          node.inputs.remove('a')
          return false
        })
      )
      const target = probe({ inputs: ['a', 'b'] })

      const link = source().connect(0, target, 0)

      expect(link).not.toBeNull()
      expect(target.inputs.map(({ name }) => name)).toEqual(['a', 'b'])
      expect(reportError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'canConnect only answers; it cannot edit.'
        }),
        expect.objectContaining({ tags: { event: 'canConnect' } })
      )
    })

    it('reports an edit a hook makes through comfy.nodes under the pack that added the hook', () => {
      const edited: DispatchResult[] = []
      extend((builder) =>
        builder.canConnect(() => {
          const asked = graph.nodes.find(({ type }) => type === TYPE)
          const askedId = asked && idOf(asked)
          assert(askedId)
          edited.push(nodeEdits.setTitle(askedId, 'Asked'))
          return true
        })
      )
      const target = probe({ inputs: ['in'] })

      expect(source().connect(0, target, 0)).not.toBeNull()
      expect(edited).toMatchObject([{ ok: false, reason: 'edit_not_allowed' }])
      expect(reportError).toHaveBeenCalledWith(
        expect.objectContaining({
          message:
            'test-pack: nodes.setTitle cannot edit inside a question callback.'
        }),
        expect.objectContaining({ errorType: 'node_api_edit_not_allowed' })
      )
    })

    it('asks the hooks at both ends', () => {
      const asked: string[] = []
      extend((builder) =>
        builder.canConnect((_, event) => {
          asked.push(event.side)
          return true
        })
      )
      const from = probe({ outputs: ['out'] })
      const target = probe({ inputs: ['in'] })

      expect(from.connect(0, target, 0)).not.toBeNull()
      expect(asked).toEqual(['output', 'input'])
    })

    it('lets a link through when no hook refuses it, even one that throws', () => {
      extend((builder) => {
        builder.canConnect(() => true)
        builder.canConnect(() => {
          throw new Error('hook failed')
        })
      })
      const target = probe({ inputs: ['a'] })

      expect(source().connect(0, target, 0)).not.toBeNull()
      expect(reportError).toHaveBeenCalledOnce()
    })

    it('keeps a refusal of an output link the type itself makes, after the hooks allowed it', () => {
      class Refusing extends LGraphNode {
        override onConnectOutput() {
          return false
        }
      }
      host.nodeTypeHooks.beforeRegisterNodeDef(Refusing, hostNodeDef('NoOut'))
      LiteGraph.registerNodeType('NoOut', Refusing)
      const allow = vi.fn(() => true)
      onTestFinished(
        defs.extend(packId, 'NoOut', (builder) => builder.canConnect(allow))
      )
      const from = LiteGraph.createNode('NoOut')
      assert(from)
      from.addOutput('out', '*')
      graph.add(from)
      const target = probe({ inputs: ['a'] })

      expect(from.connect(0, target, 0)).toBeNull()
      expect(allow).toHaveBeenCalledOnce()
    })

    it('keeps a refusal the type itself makes, after the hooks allowed it', () => {
      class Refusing extends LGraphNode {
        override onConnectInput() {
          return false
        }
      }
      host.nodeTypeHooks.beforeRegisterNodeDef(
        Refusing,
        hostNodeDef('Refusing')
      )
      LiteGraph.registerNodeType('Refusing', Refusing)
      const allow = vi.fn(() => true)
      onTestFinished(
        defs.extend(packId, 'Refusing', (builder) => builder.canConnect(allow))
      )
      const target = LiteGraph.createNode('Refusing')
      assert(target)
      target.addInput('a', '*')
      graph.add(target)

      expect(source().connect(0, target, 0)).toBeNull()
      expect(allow).toHaveBeenCalledOnce()
    })

    it('does not call the type’s own onConnectInput for a link a hook refuses', () => {
      const onConnectInput = vi.fn(() => true)
      class Watching extends LGraphNode {
        override onConnectInput = onConnectInput
      }
      host.nodeTypeHooks.beforeRegisterNodeDef(
        Watching,
        hostNodeDef('Watching')
      )
      LiteGraph.registerNodeType('Watching', Watching)
      const refuse = vi.fn(() => false)
      onTestFinished(
        defs.extend(packId, 'Watching', (builder) => builder.canConnect(refuse))
      )
      const target = LiteGraph.createNode('Watching')
      assert(target)
      target.addInput('a', '*')
      graph.add(target)

      expect(source().connect(0, target, 0)).toBeNull()
      expect(refuse).toHaveBeenCalledOnce()
      expect(onConnectInput).not.toHaveBeenCalled()
    })
  })

  describe('onPropertyChanged and validateProperty', () => {
    function changes(respond: (event: PropertyChangeEvent) => void = () => {}) {
      const events: PropertyChangeEvent[] = []
      extend((builder) =>
        builder.onPropertyChanged((_, event) => {
          events.push(event)
          respond(event)
        })
      )
      return events
    }

    function checks(answer: (event: PropertyChangeEvent) => unknown) {
      const seen: PropertyChangeEvent[] = []
      extend((builder) =>
        Reflect.apply(builder.validateProperty, builder, [
          (_: NodeHandle, event: PropertyChangeEvent) => {
            seen.push(event)
            return answer(event)
          }
        ])
      )
      return seen
    }

    const atMostTen = (event: PropertyChangeEvent): PropertyValidation => ({
      valid: true,
      value: Math.min(Number(event.value), 10)
    })

    function warnings() {
      return useToast().toasts.filter((toast) => toast.kind === 'warning')
    }

    it('hears a property set, with a frozen copy of the value', () => {
      const events = changes()
      const node = probe()
      const value = { nested: [1] }

      node.setProperty('shape', value)

      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({ name: 'shape', value })
      expect(events[0].value).not.toBe(value)
      expect(Object.isFrozen(events[0].value)).toBe(true)
    })

    it('stores the value a check returns, and tells the listeners that value', () => {
      checks(atMostTen)
      const events = changes()
      const node = probe()

      node.setProperty('max', 50)

      expect(node.properties.max).toBe(10)
      expect(events.map((event) => event.value)).toEqual([10])
    })

    it('stores the value set when a check answers true', () => {
      const seen = checks(() => true)
      const node = probe()

      node.setProperty('max', 50)

      expect(seen[0]).toMatchObject({ name: 'max', value: 50 })
      expect(node.properties.max).toBe(50)
    })

    it('refuses the change with a message: the old value stays, setProperty answers false, the host shows the message and no listener hears it', () => {
      checks(() => ({ valid: false, message: 'Max must be at most 10' }))
      const events = changes()
      const node = probe()
      node.properties.max = 5
      const handle = comfy.graph.node(String(node.id))
      assert(handle)

      expect(handle.setProperty('max', 50)).toBe(false)

      expect(node.properties.max).toBe(5)
      expect(events).toEqual([])
      expect(warnings()).toEqual([
        expect.objectContaining({ description: 'Max must be at most 10' })
      ])
    })

    it('refuses without a message and shows nothing', () => {
      checks(() => ({ valid: false }))
      const node = probe()
      node.properties.max = 5

      node.setProperty('max', 50)

      expect(node.properties.max).toBe(5)
      expect(warnings()).toEqual([])
    })

    it.for([
      { answer: undefined, name: 'nothing' },
      { answer: 7, name: 'a bare value' },
      { answer: { valid: true }, name: 'valid with no value' },
      {
        answer: { valid: false, message: 3 },
        name: 'a message that is not text'
      },
      { answer: 'yes', name: 'text' }
    ])('refuses and reports a check that answers $name', ({ answer }) => {
      checks(() => answer)
      const node = probe()
      node.properties.max = 5

      node.setProperty('max', 50)

      expect(node.properties.max).toBe(5)
      expect(reportError).toHaveBeenCalledWith(
        expect.any(TypeError),
        expect.objectContaining({ tags: { event: 'validateProperty' } })
      )
    })

    it('refuses a change whose check throws, and reports it', () => {
      checks(() => {
        throw new Error('check failed')
      })
      const node = probe()
      node.properties.max = 5

      node.setProperty('max', 50)

      expect(node.properties.max).toBe(5)
      expect(reportError).toHaveBeenCalledOnce()
    })

    it('refuses an edit the check makes, and the failed check refuses the change', () => {
      extend((builder) =>
        builder.validateProperty((handle) => {
          handle.setTitle('Checked')
          return true
        })
      )
      const node = probe()
      node.title = 'Probe'
      node.properties.max = 5

      node.setProperty('max', 50)

      expect(node.title).toBe('Probe')
      expect(node.properties.max).toBe(5)
      expect(reportError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'validateProperty only answers; it cannot edit.'
        }),
        expect.objectContaining({ tags: { event: 'validateProperty' } })
      )
    })

    it("ports rgthree's Seed clamp: randomMax at most 2^50 and randomMin at least -2^50", () => {
      const LIMIT = 2 ** 50
      extend((builder) =>
        builder.validateProperty((_, { name, value }) => {
          if (name === 'randomMax' && Number(value) > LIMIT)
            return { valid: true, value: LIMIT }
          if (name === 'randomMin' && Number(value) < -LIMIT)
            return { valid: true, value: -LIMIT }
          return true
        })
      )
      const node = probe()
      const handle = comfy.graph.node(String(node.id))
      assert(handle)

      expect(handle.setProperty('randomMax', 2 ** 60)).toBe(false)
      handle.setProperty('randomMin', -(2 ** 60))
      handle.setProperty('randomFor', 3)

      expect(node.properties).toMatchObject({
        randomMax: LIMIT,
        randomMin: -LIMIT,
        randomFor: 3
      })
    })

    it('gives the listeners a pure notification: setValue and reject are gone', () => {
      const events = changes()
      const node = probe()

      node.setProperty('max', 50)

      expect(events[0]).not.toHaveProperty('setValue')
      expect(events[0]).not.toHaveProperty('reject')
      expect(node.properties.max).toBe(50)
    })

    it('hears a property deleted through the API, with no value', () => {
      const events = changes()
      const node = probe()
      node.properties.max = 5
      const handle = comfy.graph.node(String(node.id))
      assert(handle)

      expect(handle.setProperty('max', undefined)).toBe(true)

      expect(events).toHaveLength(1)
      expect(events[0]).toMatchObject({ name: 'max', value: undefined })
      expect(Object.hasOwn(node.properties, 'max')).toBe(false)
    })

    it('keeps the value a check gives instead of a deletion', () => {
      checks(() => ({ valid: true, value: 1 }))
      const node = probe()
      node.properties.max = 5
      const handle = comfy.graph.node(String(node.id))
      assert(handle)

      expect(handle.setProperty('max', undefined)).toBe(false)

      expect(node.properties.max).toBe(1)
    })

    it('is not asked for a value a workflow load restores, so the next save writes the saved one', () => {
      const seen = checks(atMostTen)
      const restored = changes()
      probe().properties.level = 99
      const saved = graph.serialize()
      const loaded = new LGraph()

      loaded.configure(saved)

      expect(seen).toEqual([])
      expect(restored.map((event) => event.value)).toContain(99)
      expect(loaded.serialize().nodes[0].properties).toMatchObject({
        level: 99
      })
    })

    it('is asked for a property a pack sets while the node loads', () => {
      checks(atMostTen)
      extend((builder) =>
        builder.onConfigured((handle) => handle.setProperty('level', 50))
      )
      const node = probe()

      node.configure({ ...node.serialize(), properties: { other: 1 } })

      expect(node.properties.level).toBe(10)
    })

    it('is asked for a property set after a load', () => {
      checks(atMostTen)
      const node = probe()
      node.configure({ ...node.serialize(), properties: { level: 99 } })

      node.setProperty('level', 50)

      expect(node.properties.level).toBe(10)
    })

    it('chains the checks: each sees the value the one before it chose, and the first refusal wins', () => {
      checks(() => ({ valid: true, value: 30 }))
      const second = checks(atMostTen)
      const node = probe()

      node.setProperty('max', 50)

      expect(second[0].value).toBe(30)
      expect(node.properties.max).toBe(10)

      checks(() => ({ valid: false, message: 'first' }))
      const after = checks(() => ({ valid: false, message: 'second' }))
      const next = probe()
      next.properties.max = 1

      next.setProperty('max', 5)

      expect(next.properties.max).toBe(1)
      expect(after).toEqual([])
      expect(warnings().map((toast) => toast.description)).toEqual(['first'])
    })

    it('refuses and reports a value a workflow cannot save', () => {
      checks(() => ({ valid: true, value: 10n }))
      const node = probe()
      node.properties.max = 5

      node.setProperty('max', 50)

      expect(node.properties.max).toBe(5)
      expect(reportError).toHaveBeenCalledWith(
        expect.any(TypeError),
        expect.objectContaining({ tags: { event: 'validateProperty' } })
      )
    })

    it('is not asked about a pack property, which no pack may change', () => {
      const seen = checks(() => ({ valid: false }))
      const node = probe()

      node.setProperty('cnr_id', 'mine')

      expect(node.properties.cnr_id).toBe('mine')
      expect(seen).toEqual([])
    })

    it('gives every hook one frozen copy of the new value, apart from the value set', () => {
      const values: unknown[] = []
      changes((event) => values.push(event.value))
      changes((event) => values.push(event.value, event.value))
      const node = probe()
      const given = { deep: { level: 1 } }

      node.setProperty('max', given)
      given.deep.level = 2

      expect(values).toEqual([
        { deep: { level: 1 } },
        { deep: { level: 1 } },
        { deep: { level: 1 } }
      ])
      const [first] = values
      assert(typeof first === 'object' && first !== null && 'deep' in first)
      expect(new Set(values)).toEqual(new Set([first]))
      expect(first).not.toBe(given)
      expect(Object.isFrozen(first)).toBe(true)
      expect(Object.isFrozen(first.deep)).toBe(true)
    })

    it('keeps a refusal the type itself makes, without telling the hooks', () => {
      class Refusing extends LGraphNode {
        override onPropertyChanged() {
          return false
        }
      }
      host.nodeTypeHooks.beforeRegisterNodeDef(Refusing, hostNodeDef('Fixed'))
      LiteGraph.registerNodeType('Fixed', Refusing)
      const onPropertyChanged = vi.fn()
      onTestFinished(
        defs.extend(packId, 'Fixed', (builder) =>
          builder.onPropertyChanged(onPropertyChanged)
        )
      )
      const node = LiteGraph.createNode('Fixed')
      assert(node)
      graph.add(node)
      node.properties.max = 5

      node.setProperty('max', 50)

      expect(node.properties.max).toBe(5)
      expect(onPropertyChanged).not.toHaveBeenCalled()
    })

    it('hears a node only once it is in a graph', () => {
      const events = changes()
      const node = LiteGraph.createNode(TYPE)
      assert(node)

      node.setProperty('max', 1)

      expect(events).toEqual([])

      graph.add(node)
      node.setProperty('max', 2)

      expect(events.map((event) => event.value)).toEqual([2])
    })
  })

  describe('pointer hooks', () => {
    const pointer = fromPartial<CanvasPointerEvent>({})

    it('hears the pointer enter and leave a node', () => {
      const hovering: boolean[] = []
      extend((builder) => builder.onHover((_, isOver) => hovering.push(isOver)))
      const node = probe()

      node.onMouseEnter?.(pointer)
      node.onMouseLeave?.(pointer)

      expect(hovering).toEqual([true, false])
    })

    it('hears a double click', () => {
      const onDoubleClick = vi.fn()
      extend((builder) => builder.onDoubleClick(onDoubleClick))
      const node = probe()

      node.onDblClick?.(pointer, [0, 0], fromPartial<LGraphCanvas>({}))

      expect(onDoubleClick).toHaveBeenCalledOnce()
    })
  })

  describe('canDrop and onDrop', () => {
    const png = () => fileOf('picture.png', 'image/png')
    const text = () => fileOf('notes.txt', 'text/plain')
    const isImage = (_: unknown, file: DraggedFile) =>
      file.type.startsWith('image/')

    it('asks canDrop for each file being dragged, with the type and no name yet', () => {
      const asked: [string, DraggedFile][] = []
      extend((builder) =>
        builder.canDrop((handle, file) => {
          asked.push([handle.id, file])
          return true
        })
      )
      const node = probe()

      expect(node.onDragOver?.(dragEvent('dragover', [text(), png()]))).toBe(
        true
      )
      expect(asked).toEqual([
        [String(node.id), { name: undefined, type: 'text/plain' }]
      ])
    })

    it('marks the node as the drop target only when a file is taken', () => {
      extend((builder) => builder.canDrop(isImage))
      const node = probe()

      expect(node.onDragOver?.(dragEvent('dragover', [text()]))).toBe(false)
      expect(node.onDragOver?.(dragEvent('dragover', [png()]))).toBe(true)
    })

    it('does not take a file for an answer that is truthy but not true, or a canDrop that throws', () => {
      extend((builder) => {
        Reflect.apply(builder.canDrop, builder, [() => 'yes'])
        builder.canDrop(() => {
          throw new Error('hook failed')
        })
      })
      const node = probe()

      expect(node.onDragOver?.(dragEvent('dragover'))).toBe(false)
      expect(reportError).toHaveBeenCalledOnce()
    })

    it('claims the drop synchronously and hands onDrop each file its builder took', async () => {
      const handed: [string, File][] = []
      extend((builder) => {
        builder.canDrop(isImage)
        builder.onDrop(async (handle, file) => {
          handed.push([handle.id, file])
        })
      })
      const node = probe()
      const image = png()

      expect(node.onDragDrop?.(dragEvent('drop', [text(), image]))).toBe(true)
      expect(handed).toEqual([[String(node.id), image]])
    })

    it('gives a file only to the onDrop of the builder whose canDrop took it', () => {
      const images: string[] = []
      const texts: string[] = []
      extend((builder) => {
        builder.canDrop(isImage)
        builder.onDrop((_, file) => {
          images.push(file.name)
        })
      })
      extend((builder) => {
        builder.canDrop((_, file) => file.type === 'text/plain')
        builder.onDrop((_, file) => {
          texts.push(file.name)
        })
      })
      const node = probe()

      void node.onDragDrop?.(dragEvent('drop', [text(), png()]))

      expect(images).toEqual(['picture.png'])
      expect(texts).toEqual(['notes.txt'])
    })

    it('leaves the drop to the editor when no canDrop takes a file, and calls no onDrop', () => {
      const handled = vi.fn()
      extend((builder) => {
        builder.canDrop(() => false)
        builder.onDrop(handled)
      })
      const node = probe()

      expect(node.onDragDrop?.(dragEvent('drop'))).toBe(false)
      expect(handled).not.toHaveBeenCalled()
    })

    it('reports an onDrop that rejects, and the drop stays claimed', async () => {
      extend((builder) => {
        builder.canDrop(() => true)
        builder.onDrop(() => Promise.reject(new Error('hook rejected')))
      })
      const node = probe()

      expect(node.onDragDrop?.(dragEvent('drop'))).toBe(true)
      await vi.waitFor(() => expect(reportError).toHaveBeenCalledOnce())
    })

    it('refuses an edit canDrop makes, so the hook takes nothing and is reported', () => {
      extend((builder) =>
        builder.canDrop((handle) => {
          handle.setTitle('Taken')
          return true
        })
      )
      const node = probe()
      node.title = 'Probe'

      expect(node.onDragOver?.(dragEvent('dragover'))).toBe(false)
      expect(node.onDragDrop?.(dragEvent('drop'))).toBe(false)

      expect(node.title).toBe('Probe')
      expect(reportError).toHaveBeenCalledWith(
        expect.objectContaining({
          message: 'canDrop only answers; it cannot edit.'
        }),
        expect.objectContaining({ tags: { event: 'canDrop' } })
      )
    })

    it('has no onDragOver: canDrop decides the drag', () => {
      extend((builder) => expect(builder).not.toHaveProperty('onDragOver'))
    })

    it('asks no hook once the extension is disposed', () => {
      const take = vi.fn(() => true)
      const stop = extend((builder) => builder.canDrop(take))
      const node = probe()

      stop()

      expect(node.onDragOver?.(dragEvent('dragover'))).toBe(false)
      expect(take).not.toHaveBeenCalled()
    })

    it('keeps an acceptance the type itself makes, without asking the hooks', () => {
      class Accepting extends LGraphNode {
        override onDragOver() {
          return true
        }
      }
      host.nodeTypeHooks.beforeRegisterNodeDef(
        Accepting,
        hostNodeDef('Accepting')
      )
      LiteGraph.registerNodeType('Accepting', Accepting)
      const refuse = vi.fn(() => false)
      onTestFinished(
        defs.extend(packId, 'Accepting', (builder) => builder.canDrop(refuse))
      )
      const node = LiteGraph.createNode('Accepting')
      assert(node)
      graph.add(node)

      expect(node.onDragOver?.(dragEvent('dragover'))).toBe(true)
      expect(refuse).not.toHaveBeenCalled()
    })

    it.for([
      { own: 'claims it', claimed: true, handed: 0 },
      { own: 'leaves it', claimed: false, handed: 1 }
    ])(
      'hands the files over only when the type’s own drop handling $own',
      async ({ claimed, handed }) => {
        const own: DragEvent[] = []
        class Dropping extends LGraphNode {
          override async onDragDrop(event: DragEvent) {
            own.push(event)
            return claimed
          }
        }
        host.nodeTypeHooks.beforeRegisterNodeDef(
          Dropping,
          hostNodeDef('Dropping')
        )
        LiteGraph.registerNodeType('Dropping', Dropping)
        const hook = vi.fn()
        onTestFinished(
          defs.extend(packId, 'Dropping', (builder) => {
            builder.canDrop(() => true)
            builder.onDrop(hook)
          })
        )
        const node = LiteGraph.createNode('Dropping')
        assert(node)
        graph.add(node)
        const event = dragEvent('drop')

        await expect(node.onDragDrop?.(event)).resolves.toBe(true)
        expect(own).toEqual([event])
        expect(hook).toHaveBeenCalledTimes(handed)
      }
    )
  })

  describe('in app mode', () => {
    it('asks no hook when the methods run on app mode’s copy of the node, though the node itself asks them', () => {
      const take = vi.fn(() => true)
      const dropped = vi.fn()
      extend((builder) => {
        builder.canDrop(take)
        builder.onDrop(dropped)
      })
      const node = probe()
      const copy = {
        ...node._state,
        onDragOver: node.onDragOver,
        onDragDrop: node.onDragDrop
      }

      expect(copy.onDragOver?.(dragEvent('dragover'))).toBe(false)
      expect(copy.onDragDrop?.(dragEvent('drop'))).toBe(false)
      expect(take).not.toHaveBeenCalled()

      expect(node.onDragOver?.(dragEvent('dragover'))).toBe(true)
      expect(node.onDragDrop?.(dragEvent('drop'))).toBe(true)
      expect(dropped).toHaveBeenCalledOnce()
    })
  })

  describe('a defined type', () => {
    it('runs the connection and property hooks its definition adds', () => {
      const onConnectionsChanged = vi.fn()
      const onPropertyChanged = vi.fn()
      onTestFinished(
        defs.define(
          packId,
          { type: 'Defined', inputs: [{ name: 'in', type: '*' }] },
          (builder) => {
            builder.onConnectionsChanged(onConnectionsChanged)
            builder.onPropertyChanged(onPropertyChanged)
          }
        )
      )
      const node = LiteGraph.createNode('Defined')
      assert(node)
      graph.add(node)

      source().connect(0, node, 0)
      node.setProperty('max', 1)

      expect(onConnectionsChanged).toHaveBeenCalledOnce()
      expect(onPropertyChanged).toHaveBeenCalledOnce()
    })
  })
})
