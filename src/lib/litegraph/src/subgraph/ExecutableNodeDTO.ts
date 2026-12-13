import type {
  LGraph,
  LGraphNode,
  LLink,
  Subgraph,
  SubgraphNode
} from '@comfyorg/graph-model/entityRegistry'
import { inputLinkId } from '@/lib/litegraph/src/node/slotLinks'
import { hostInputOf } from '@/lib/litegraph/src/subgraph/hostInput'
import { useWidgetValueStore } from '@/stores/widgetValueStore'

import type { SerializedNodeId } from '@comfyorg/graph-model/nodeId'
import type { LinkId } from '@comfyorg/graph-model/linkId'
import { InvalidLinkError } from '@/lib/litegraph/src/infrastructure/InvalidLinkError'
import { NullGraphError } from '@/lib/litegraph/src/infrastructure/NullGraphError'
import { RecursionError } from '@/lib/litegraph/src/infrastructure/RecursionError'
import { SlotIndexError } from '@/lib/litegraph/src/infrastructure/SlotIndexError'
import type { ISlotType } from '@comfyorg/graph-model/interfaces'
import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import { litegraph } from '@/lib/litegraph/src/litegraphInstance'
import { reportError } from '@comfyorg/telemetry/reportError'

export type ExecutionId = string

/**
 * Interface describing the data transfer objects used when compiling a graph for execution.
 */
export type ExecutableLGraphNode = Omit<
  ExecutableNodeDTO,
  'graph' | 'node' | 'subgraphNode'
>

/**
 * The end result of resolving a DTO input.
 * When a widget value is returned, {@link widgetInfo} is present and {@link origin_slot} is `-1`.
 */
type ResolvedInput = {
  /** DTO for the node that the link originates from. */
  node: ExecutableLGraphNode
  /** Full unique execution ID of the node that the link originates from. In the case of a widget value, this is the ID of the subgraph node. */
  origin_id: ExecutionId
  /** The slot index of the output on the node that the link originates from. `-1` when widget value is set. */
  origin_slot: number
  /** Boxed widget value (e.g. for widgets). If this box is `undefined`, then an input link is connected, and widget values from the subgraph node are ignored. */
  widgetInfo?: { value: unknown }
  /** `true` when {@link widgetInfo} is a virtual node's value, which only inputs without a widget accept. */
  virtualValue?: true
}

/**
 * Concrete implementation of {@link ExecutableLGraphNode}.
 * @remarks This is the class that is used to create the data transfer objects for executable nodes.
 */
export class ExecutableNodeDTO implements ExecutableLGraphNode {
  applyToGraph?(
    ...args: Parameters<NonNullable<LGraphNode['applyToGraph']>>
  ): ReturnType<NonNullable<LGraphNode['applyToGraph']>>

  /** The graph that this node is a part of. */
  readonly graph: LGraph | Subgraph

  /** Own inputs, then ones owned via the subgraph node (`ownerSlot`). */
  inputs: {
    linkId: LinkId | null
    name: string
    type: ISlotType
    ownerSlot?: number
  }[]

  /** Backing field for {@link id}. */
  private _id: ExecutionId

  /**
   * The path to the actual node through subgraph instances, represented as a list of all subgraph node IDs (instances),
   * followed by the actual original node ID within the subgraph. Each segment is separated by `:`.
   *
   * e.g. `1:2:3`:
   * - `1` is the node ID of the first subgraph node in the parent workflow
   * - `2` is the node ID of the second subgraph node in the first subgraph
   * - `3` is the node ID of the actual node in the subgraph definition
   */
  get id() {
    return this._id
  }

  get type() {
    return this.node.type
  }

  get title() {
    return this.node.title
  }

  get mode() {
    return this.node.mode
  }

  get comfyClass() {
    return this.node.comfyClass
  }

  get properties() {
    return this.node.properties
  }

  get isVirtualNode() {
    return this.node.isVirtualNode
  }

  get widgets() {
    return this.node.widgets
  }

  get subgraphId() {
    return this.subgraphNode?.subgraph.id
  }

  constructor(
    /** The actual node that this DTO wraps. */
    readonly node: LGraphNode | SubgraphNode,
    /** A list of subgraph instance node IDs from the root graph to the containing instance. @see {@link id} */
    readonly subgraphNodePath: readonly SerializedNodeId[],
    /** A flattened map of all DTOs in this node network. Subgraph instances have been expanded into their inner nodes. */
    readonly nodesByExecutionId: Map<ExecutionId, ExecutableLGraphNode>,
    /** The actual subgraph instance that contains this node, otherwise undefined. */
    readonly subgraphNode?: SubgraphNode
  ) {
    if (!node.graph) throw new NullGraphError()

    // Set the internal ID of the DTO
    this._id = [...this.subgraphNodePath, this.node.id].join(':')
    this.graph = node.graph
    this.inputs = this.node.inputs.map((x, index) => ({
      linkId: inputLinkId(node.graph!, node.id, index) ?? null,
      name: x.name,
      type: x.type
    }))
    this.inputs.push(...this._ownedInputs())

    // Only create a wrapper if the node has an applyToGraph method
    if (this.node.applyToGraph) {
      this.applyToGraph = (...args) => this.node.applyToGraph?.(...args)
    }
  }

  private _subgraphNodeDto(): ExecutableLGraphNode | undefined {
    return this.nodesByExecutionId.get(this.subgraphNodePath.join(':'))
  }

  private _ownedInputs(): ExecutableNodeDTO['inputs'] {
    const { subgraphNode } = this
    const subgraphNodeDto = this._subgraphNodeDto()
    if (!subgraphNode || !subgraphNodeDto) return []

    return this.inputs.flatMap((input) => {
      const link =
        input.linkId == null ? null : this.graph.getLink(input.linkId)
      if (!link?.originIsIoNode) return []
      const owner = hostInputOf(
        subgraphNode,
        subgraphNode.subgraph.inputs.at(link.origin_slot)
      )
      if (!owner) return []
      const prefix = `${owner.name}.`
      return subgraphNodeDto.inputs.flatMap((ownerInput, ownerSlot) =>
        ownerInput.name.startsWith(prefix) &&
        !subgraphNode.inputs[ownerSlot]?._subgraphSlot
          ? [
              {
                linkId: null,
                name: input.name + ownerInput.name.slice(owner.name.length),
                type: ownerInput.type,
                ownerSlot
              }
            ]
          : []
      )
    })
  }

  private _hostWidgetInput(
    subgraphNode: SubgraphNode,
    input: INodeInputSlot
  ): ResolvedInput | undefined {
    const widget = subgraphNode.getWidgetFromSlot(input)
    if (!widget || widget.options.serialize === false) return
    return {
      node: this,
      origin_id: this.id,
      origin_slot: -1,
      widgetInfo: { value: widget.value }
    }
  }

  /** Returns either the DTO itself, or the DTOs of the inner nodes of the subgraph. */
  getInnerNodes(): ExecutableLGraphNode[] {
    return this.node.isSubgraphNode()
      ? this.node.getInnerNodes(this.nodesByExecutionId, this.subgraphNodePath)
      : [this]
  }

  /**
   * Resolves the executable node & link IDs for a given input slot.
   * @param slot The slot index of the input.
   * @param visited Leave empty unless overriding this method.
   * A set of unique IDs, used to guard against infinite recursion.
   * If overriding, ensure that the set is passed on all recursive calls.
   * @returns The node and the origin ID / slot index of the output.
   */
  resolveInput(
    slot: number,
    visited = new Set<string>(),
    type?: ISlotType
  ): ResolvedInput | undefined {
    const uniqueId = `${this.subgraphNode?.subgraph.id}:${this.node.id}[I]${slot}`
    if (visited.has(uniqueId))
      throw new RecursionError(
        `Circular reference detected while resolving input ${slot} of node [${this.id}]. ` +
          `This creates an infinite loop in link resolution. UniqueID: [${uniqueId}]`
      )
    visited.add(uniqueId)

    const input = this.inputs.at(slot)
    if (!input)
      throw new SlotIndexError(
        `No input found for flattened id [${this.id}] slot [${slot}]`
      )
    const { subgraphNode } = this
    if (input.ownerSlot !== undefined)
      return this._resolveHostInput(
        subgraphNode?.inputs[input.ownerSlot],
        visited,
        type
      )
    if (input.linkId == null) return

    const link = this.graph.getLink(input.linkId)
    if (!link)
      throw new InvalidLinkError(
        `No link found in parent graph for id [${this.id}] slot [${slot}] ${input.name}`
      )
    if (subgraphNode && link.originIsIoNode) {
      const subgraphInput = subgraphNode.subgraph.inputs.at(link.origin_slot)
      return this._resolveHostInput(
        hostInputOf(subgraphNode, subgraphInput),
        visited,
        type
      )
    }

    return this._resolveGraphLink(link, input, visited, type)
  }

  private _resolveGraphLink(
    link: LLink,
    input: ExecutableNodeDTO['inputs'][number],
    visited: Set<string>,
    type?: ISlotType
  ): ResolvedInput | undefined {
    const outputNodeExecutionId: ExecutionId = [
      ...this.subgraphNodePath,
      link.origin_id
    ].join(':')
    const outputNodeDto = this.nodesByExecutionId.get(outputNodeExecutionId)
    if (!outputNodeDto) {
      const details = {
        id: this.id,
        nodeType: this.type,
        inputName: input.name,
        linkId: link.id,
        originId: link.origin_id,
        originSlot: link.origin_slot
      }
      console.warn(
        `[ExecutableNodeDTO] Input link has no origin node; skipping input [${link.target_slot}] ${input.name}`,
        details
      )
      reportDanglingInputLink(this.graph, details)
      return
    }
    const resolved = outputNodeDto.resolveOutput(
      link.origin_slot,
      type ?? input.type,
      visited
    )
    if (this.node.inputs[link.target_slot]?.widget)
      return resolved?.virtualValue ? undefined : resolved

    return resolved ?? this._resolveWidgetlessVirtualValue(link, outputNodeDto)
  }

  private _resolveWidgetlessVirtualValue(
    link: LLink,
    outputNodeDto: ExecutableLGraphNode
  ): ResolvedInput | undefined {
    if (
      outputNodeDto.mode === LGraphEventMode.NEVER ||
      outputNodeDto.mode === LGraphEventMode.BYPASS
    )
      return

    const value = this.graph
      .getNodeById(link.origin_id)
      ?.resolveVirtualValue?.(link.origin_slot)
    if (value === undefined) return
    return {
      node: outputNodeDto,
      origin_id: outputNodeDto.id,
      origin_slot: -1,
      widgetInfo: { value },
      virtualValue: true
    }
  }

  private _resolveHostInput(
    hostInput: INodeInputSlot | undefined,
    visited: Set<string>,
    type?: ISlotType
  ): ResolvedInput | undefined {
    const { subgraphNode } = this
    if (!subgraphNode || !hostInput) return
    const slot = subgraphNode.inputs.indexOf(hostInput)
    if (!subgraphNode.isInputConnected(slot))
      return this._hostWidgetInput(subgraphNode, hostInput)
    const subgraphNodeDto = this._subgraphNodeDto()
    if (!subgraphNodeDto)
      throw new Error(
        `No subgraph node DTO found for id [${this.subgraphNodePath.join(':')}]`
      )
    return subgraphNodeDto.resolveInput(slot, visited, type)
  }

  /**
   * Determines whether this output is a valid endpoint for a link (non-virtual, non-bypass).
   * @param slot The slot index of the output.
   * @param type The type of the input
   * @param visited A set of unique IDs to guard against infinite recursion. See {@link resolveInput}.
   * @returns The node and the origin ID / slot index of the output.
   */
  resolveOutput(
    slot: number,
    type: ISlotType,
    visited: Set<string>
  ): ResolvedInput | undefined {
    const uniqueId = `${this.subgraphNode?.subgraph.id}:${this.node.id}[O]${slot}`
    if (visited.has(uniqueId)) {
      const nodeInfo = `${this.node.id}${this.node.title ? ` (${this.node.title})` : ''}`
      const pathInfo =
        this.subgraphNodePath.length > 0
          ? ` at path ${this.subgraphNodePath.join(':')}`
          : ''
      throw new RecursionError(
        `Circular reference detected while resolving output ${slot} of node ${nodeInfo}${pathInfo}. ` +
          `This creates an infinite loop in link resolution. UniqueID: [${uniqueId}]`
      )
    }
    visited.add(uniqueId)

    // Muted nodes produce no output
    if (this.mode === LGraphEventMode.NEVER) return

    // Upstreamed: Bypass nodes are bypassed using the first input with matching type
    if (this.mode === LGraphEventMode.BYPASS) {
      // Bypass nodes by finding first input with matching type
      const matchingIndex = this._getBypassSlotIndex(slot, type)

      // No input types match - bypass not possible
      if (matchingIndex === -1) {
        console.warn(
          `[ExecutableNodeDTO.resolveOutput] No input types match type [${type}] for id [${this.id}] slot [${slot}]`,
          this
        )
        return
      }

      return this.resolveInput(matchingIndex, visited)
    }

    const { node } = this
    if (node.isSubgraphNode())
      return this._resolveSubgraphOutput(slot, type, visited)

    if (node.isVirtualNode) {
      // Cross-graph virtual nodes (e.g. Set/Get) resolve their source directly.
      const virtualSource = this.node.resolveVirtualOutput?.(slot)
      if (virtualSource) {
        const inputNodeDto = [...this.nodesByExecutionId.values()].find(
          (dto) =>
            dto instanceof ExecutableNodeDTO && dto.node === virtualSource.node
        )
        if (!inputNodeDto)
          throw new Error(
            `No DTO found for virtual source node [${virtualSource.node.id}]`
          )

        return inputNodeDto.resolveOutput(virtualSource.slot, type, visited)
      }
      const virtualLink = this.node.getInputLink(slot)
      if (virtualLink) {
        const { inputNode } = virtualLink.resolve(this.graph)
        if (!inputNode)
          throw new InvalidLinkError(
            `Virtual node failed to resolve parent [${this.id}] slot [${slot}]`
          )

        const inputNodeExecutionId: ExecutionId = [
          ...this.subgraphNodePath,
          inputNode.id
        ].join(':')
        const inputNodeDto = this.nodesByExecutionId.get(inputNodeExecutionId)
        if (!inputNodeDto)
          throw new Error(`No input node DTO found for id [${inputNode.id}]`)

        return inputNodeDto.resolveInput(virtualLink.target_slot, visited, type)
      }

      // Virtual nodes without a matching input should be discarded.
      return
    }

    return {
      node: this,
      origin_id: this.id,
      origin_slot: slot
    }
  }

  /**
   * Finds the index of the input slot on this node that matches the given output {@link slot} index.
   * Used when bypassing nodes.
   * @param slot The output slot index on this node
   * @param type The type of the final target input (so type list matches are accurate)
   * @returns The index of the input slot on this node, otherwise `-1`.
   */
  private _getBypassSlotIndex(slot: number, type: ISlotType) {
    const { inputs } = this
    if (inputs.length === 0) return -1

    const oppositeInput = inputs.at(slot)
    const outputType = this.node.outputs[slot].type

    // Any type short circuit - match slot ID, fallback to first slot
    if (type === '*' || type === '') {
      return inputs.length > slot ? slot : 0
    }

    // Prefer input with the same slot ID
    if (
      oppositeInput &&
      litegraph().isValidConnection(oppositeInput.type, outputType) &&
      litegraph().isValidConnection(oppositeInput.type, type)
    ) {
      return slot
    }

    // Preserve legacy behaviour; use exact match first.
    const exactMatch = inputs.findIndex((input) => input.type === type)
    if (exactMatch !== -1) return exactMatch

    // Find first matching slot - prefer exact type
    return inputs.findIndex(
      (input) =>
        litegraph().isValidConnection(input.type, outputType) &&
        litegraph().isValidConnection(input.type, type)
    )
  }

  /**
   * Resolves the link inside a subgraph node, from the subgraph IO node to the node inside the subgraph.
   * @param slot The slot index of the output on the subgraph node.
   * @param visited A set of unique IDs to guard against infinite recursion. See {@link resolveInput}.
   * @returns A DTO for the node, and the origin ID / slot index of the output.
   */
  private _resolveSubgraphOutput(
    slot: number,
    type: ISlotType,
    visited: Set<string>
  ): ResolvedInput | undefined {
    const { node } = this
    const output = node.outputs.at(slot)

    if (!output)
      throw new SlotIndexError(
        `No output found for flattened id [${this.id}] slot [${slot}]`
      )
    if (!node.isSubgraphNode())
      throw new TypeError(`Node is not a subgraph node: ${node.id}`)

    const innerResolved = node.resolveSubgraphOutputLink(slot)
    if (!innerResolved) return

    if (innerResolved.link.originIsIoNode) {
      return this.resolvePassThroughOutput(
        node,
        innerResolved.link.origin_slot,
        visited,
        type
      )
    }

    const innerNode = innerResolved.outputNode
    if (!innerNode) {
      console.warn(
        `[ExecutableNodeDTO] Subgraph output link has no origin node; skipping output [${slot}] ${output.name}`,
        { id: this.id, originId: innerResolved.link.origin_id }
      )
      reportDanglingSubgraphOutput(node.subgraph)
      return
    }

    const innerNodeExecutionId: ExecutionId = [
      ...this.subgraphNodePath,
      node.id,
      innerNode.id
    ].join(':')
    const innerNodeDto = this.nodesByExecutionId.get(innerNodeExecutionId)
    if (!innerNodeDto)
      throw new Error(
        `No inner node DTO found for id [${innerNodeExecutionId}]`
      )

    return innerNodeDto.resolveOutput(
      innerResolved.link.origin_slot,
      type,
      visited
    )
  }

  private resolvePassThroughOutput(
    node: SubgraphNode,
    inputSlot: number,
    visited: Set<string>,
    type: ISlotType
  ): ResolvedInput | undefined {
    const input = this.inputs.at(inputSlot)
    if (!input) {
      console.warn(
        `[ExecutableNodeDTO] Subgraph output passes through a missing input; skipping it`,
        { id: this.id, inputSlot }
      )
      return
    }
    if (input.linkId != null) return this.resolveInput(inputSlot, visited, type)

    const id = node.inputs.at(inputSlot)?.widgetId
    if (!id) return
    return {
      node: this,
      origin_id: this.id,
      origin_slot: -1,
      widgetInfo: { value: useWidgetValueStore().getWidget(id)?.value }
    }
  }
}

const reportedDanglingSubgraphs = new WeakSet<object>()
const reportedDanglingInputGraphs = new WeakSet<object>()

function reportDanglingInputLink(
  graph: object,
  context: Record<string, unknown>
): void {
  if (reportedDanglingInputGraphs.has(graph)) return
  reportedDanglingInputGraphs.add(graph)
  reportError(new Error('Input link has no origin node'), {
    surface: 'graph',
    context,
    errorType: 'error_resolving_input_link_origin',
    level: 'warning',
    fingerprint: ['error_resolving_input_link_origin'],
    logToConsole: false
  })
}

function reportDanglingSubgraphOutput(subgraph: object): void {
  if (reportedDanglingSubgraphs.has(subgraph)) return
  reportedDanglingSubgraphs.add(subgraph)
  reportError(new Error('Subgraph output link has no origin node'), {
    surface: 'graph',
    errorType: 'error_resolving_subgraph_output_origin',
    level: 'warning',
    fingerprint: ['error_resolving_subgraph_output_origin'],
    logToConsole: false
  })
}

type RegisteredExecutableLGraphNode = ExecutableLGraphNode
type RegisteredExecutionId = ExecutionId

declare module '@comfyorg/graph-model/entityRegistry' {
  interface LitegraphEntityRegistry {
    ExecutableLGraphNode: RegisteredExecutableLGraphNode
    ExecutionId: RegisteredExecutionId
  }
}
