import type { ComfyNode } from '@comfyorg/graph-model/workflowSchema'
import type { SerializedNodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyNodeDef, InputSpec } from '@comfyorg/object-info-parser'
import { isComboInputSpec, zComfyNodeDef } from '@comfyorg/object-info-parser'

import { slotTypeKey } from '@/lib/litegraph/src/utils/type'

export function isLegacyWidgetSpec(spec: InputSpec): boolean {
  return (
    !spec[1]?.forceInput &&
    (isComboInputSpec(spec) ||
      ['INT', 'FLOAT', 'STRING', 'BOOLEAN', 'IMAGEUPLOAD'].includes(spec[0]))
  )
}

export type GroupNodeLink = [
  sourceNodeIndex: number | null,
  sourceSlot: number,
  targetNodeIndex: number,
  targetSlot: number,
  sourceNodeId: SerializedNodeId,
  type?: unknown
]
type SlotLinks = Partial<Record<number, GroupNodeLink>>
type GroupNodeData = Partial<
  Pick<ComfyNode, 'type' | 'inputs' | 'outputs' | 'widgets_values'>
> & { index?: number; title?: string }

type GroupSchema = ComfyNodeDef & {
  input: { required: Record<string, InputSpec> }
  output: NonNullable<ComfyNodeDef['output']>
  output_name: NonNullable<ComfyNodeDef['output_name']>
  output_is_list: NonNullable<ComfyNodeDef['output_is_list']>
}

export interface GroupNodeWorkflowData {
  external?: (number | string)[][]
  links: GroupNodeLink[]
  nodes: GroupNodeData[]
  config?: Record<
    number,
    {
      input?: Record<string, { name?: string; visible?: boolean }>
      output?: Record<number, { name?: string; visible?: boolean }>
    }
  >
}

export class GroupNodeConfig {
  inputCount = 0
  oldToNewOutputMap: Partial<Record<number, Record<number, number>>> = {}
  newToOldOutputMap: Partial<
    Record<number, { node: GroupNodeData; slot: number }>
  > = {}
  oldToNewInputMap: Partial<Record<number, Record<string, number>>> = {}
  oldToNewWidgetMap: Partial<Record<number, Record<string, string | null>>> = {}
  newToOldWidgetMap: Record<
    string,
    { node: GroupNodeData; inputName: string }
  > = {}
  primitiveDefs: Partial<Record<number, GroupSchema>> = {}
  linksFrom: Partial<Record<number, Partial<Record<number, GroupNodeLink[]>>>> =
    {}
  linksTo: Partial<Record<number, SlotLinks>> = {}
  externalFrom: Partial<
    Record<number, Partial<Record<number, string | number>>>
  > = {}
  nodeDef: GroupSchema
  private convertedToProcess: (() => void)[] = []

  constructor(
    public name: string,
    public nodeData: GroupNodeWorkflowData,
    private nodeDefs: Partial<Record<string, ComfyNodeDef>> = {}
  ) {
    this.nodeDef = {
      name,
      display_name: name,
      category: 'group nodes',
      description: '',
      python_module: '',
      input: { required: {} },
      output: [],
      output_name: [],
      output_is_list: [],
      output_node: false
    }
    for (const link of nodeData.links) {
      const [source, sourceSlot, target, targetSlot] = link
      if (source === null) continue
      ;((this.linksFrom[source] ??= {})[sourceSlot] ??= []).push(link)
      ;(this.linksTo[target] ??= {})[targetSlot] = link
    }
    for (const external of nodeData.external ?? []) {
      const [node, slot] = external
      const type = external.at(2)
      if (type === undefined) continue
      ;(this.externalFrom[Number(node)] ??= {})[Number(slot)] = type
    }
  }

  build() {
    const seenInputs = {}
    const seenOutputs = {}
    for (const [index, node] of this.nodeData.nodes.entries()) {
      node.index = index
      this.processNode(node, seenInputs, seenOutputs)
    }
    for (const process of this.convertedToProcess) process()
    this.convertedToProcess = []
    return this.nodeDef
  }

  getNodeDef(node: GroupNodeData): ComfyNodeDef | undefined {
    const def = node.type ? this.nodeDefs[node.type] : undefined
    if (def) return def
    const index = node.index ?? -1
    const from = this.linksFrom[index]
    if (node.type === 'PrimitiveNode') {
      const first = from?.[0]?.[0]
      const type = first?.[5]
      const parsed = zComfyNodeDef.safeParse({
        ...this.nodeDef,
        name: 'PrimitiveNode',
        input: { required: { value: [type, {}] } },
        output: [type]
      })
      const value = parsed.success
        ? parsed.data.input?.required?.value
        : undefined
      if (value) {
        const def = {
          ...this.nodeDef,
          name: 'PrimitiveNode',
          input: { required: { value } },
          output: parsed.success ? (parsed.data.output ?? []) : []
        }
        this.primitiveDefs[index] = def
        return def
      }
    }
    if (node.type === 'Reroute') {
      const to = this.linksTo[index]?.[0]
      const target = from?.[0]?.[0]
      const type = target
        ? this.nodeData.nodes[target[2]]?.inputs?.[target[3]]?.type
        : to?.[0] != null
          ? this.nodeData.nodes[to[0]]?.outputs?.[to[1]]?.type
          : this.externalFrom[index]?.[0]
      const key = String(slotTypeKey(type ?? '*'))
      return {
        ...this.nodeDef,
        name: 'Reroute',
        input: { required: { [key]: [key, { forceInput: true }] } },
        output: [key],
        output_name: [''],
        output_is_list: [false]
      }
    }
  }

  processNode(
    node: GroupNodeData,
    seenInputs: Record<string, number>,
    seenOutputs: Record<string, number>
  ) {
    const def = this.getNodeDef(node)
    if (!def) return
    const inputs = { ...def.input?.required, ...def.input?.optional }
    const { slots, converted } = this.processWidgetInputs(
      inputs,
      node,
      Object.keys(inputs),
      seenInputs
    )
    const index = node.index ?? -1
    const mapping = (this.oldToNewInputMap[index] = {})
    this.processInputSlots(
      inputs,
      node,
      slots,
      this.linksTo[index] ?? {},
      mapping,
      seenInputs
    )
    this.convertedToProcess.push(() =>
      this.processConvertedWidgets(
        inputs,
        node,
        converted,
        this.linksTo[index] ?? {},
        mapping,
        seenInputs
      )
    )
    this.processNodeOutputs(node, seenOutputs, def)
  }

  getInputConfig(
    node: GroupNodeData,
    inputName: string,
    seenInputs: Record<string, number>,
    config: InputSpec,
    extra?: Record<string, unknown>
  ) {
    const customConfig =
      this.nodeData.config?.[node.index ?? -1]?.input?.[inputName]
    const label = node.inputs?.find((input) => input.name === inputName)?.label
    let name =
      customConfig?.name ?? (typeof label === 'string' ? label : inputName)
    let key = name
    let prefix = ''
    if ((node.type === 'PrimitiveNode' && node.title) || name in seenInputs) {
      prefix = `${node.title ?? node.type} `
      key = name = `${prefix}${inputName}`
      if (name in seenInputs) name = `${prefix}${seenInputs[name]} ${inputName}`
    }
    seenInputs[key] = (seenInputs[key] ?? 1) + 1
    if (inputName === 'seed' || inputName === 'noise_seed') {
      extra = {
        ...extra,
        control_after_generate: `${prefix}control_after_generate`
      }
    }
    if (config[0] === 'IMAGEUPLOAD') {
      const options = config[1]
      const widget =
        options && 'widget' in options && typeof options.widget === 'string'
          ? options.widget
          : 'image'
      extra = {
        ...extra,
        widget: this.oldToNewWidgetMap[node.index ?? -1]?.[widget] ?? 'image'
      }
    }
    const updated = structuredClone(config)
    if (extra) updated[1] = { ...config[1], ...extra }
    return { name, config: extra ? updated : config, customConfig }
  }

  processWidgetInputs(
    inputs: Record<string, InputSpec>,
    node: GroupNodeData,
    inputNames: string[],
    seenInputs: Record<string, number>
  ) {
    const slots: string[] = []
    const converted = new Map<number, string>()
    const widgetMap: Record<string, string | null> = (this.oldToNewWidgetMap[
      node.index ?? -1
    ] = {})
    for (const inputName of inputNames) {
      const spec = inputs[inputName]
      if (isLegacyWidgetSpec(spec)) {
        const index =
          node.inputs?.findIndex(
            (input) =>
              input.name === inputName &&
              typeof input.widget === 'object' &&
              input.widget !== null &&
              'name' in input.widget &&
              input.widget.name === inputName
          ) ?? -1
        if (index >= 0) {
          converted.set(index, inputName)
          widgetMap[inputName] = null
        } else {
          const { name, config } = this.getInputConfig(
            node,
            inputName,
            seenInputs,
            spec
          )
          this.nodeDef.input.required[name] = config
          widgetMap[inputName] = name
          this.newToOldWidgetMap[name] = { node, inputName }
        }
      } else slots.push(inputName)
    }
    return { slots, converted }
  }

  private checkPrimitiveConnection(
    link: GroupNodeLink,
    inputName: string,
    inputs: Record<string, InputSpec>
  ) {
    const source = link[0]
    if (source === null) return
    const primitive = this.primitiveDefs[source]
    if (!primitive) return
    const widgetName = this.oldToNewWidgetMap[source]?.value
    const spec = primitive.input.required.value
    primitive.input.required.value[1] = {
      ...inputs[inputName]?.[1],
      ...(widgetName &&
      (isComboInputSpec(spec) || spec[0] === 'INT' || spec[0] === 'FLOAT')
        ? {
            control_after_generate: true,
            control_prefix: widgetName.slice(0, -6)
          }
        : {})
    }
  }

  processInputSlots(
    inputs: Record<string, InputSpec>,
    node: GroupNodeData,
    slots: string[],
    linksTo: SlotLinks,
    inputMap: Record<string, number>,
    seenInputs: Record<string, number>
  ) {
    for (const [index, inputName] of slots.entries()) {
      const namedIndex =
        node.inputs?.findIndex((input) => input.name === inputName) ?? -1
      const link = linksTo[namedIndex >= 0 ? namedIndex : index]
      if (link) {
        this.checkPrimitiveConnection(link, inputName, inputs)
        continue
      }
      const { name, config, customConfig } = this.getInputConfig(
        node,
        inputName,
        seenInputs,
        inputs[inputName]
      )
      if (customConfig?.visible === false) continue
      this.nodeDef.input.required[name] = config
      inputMap[inputName] = this.inputCount++
    }
  }

  processConvertedWidgets(
    inputs: Record<string, InputSpec>,
    node: GroupNodeData,
    converted: Map<number, string>,
    linksTo: SlotLinks,
    inputMap: Record<string, number>,
    seenInputs: Record<string, number>
  ) {
    for (const [index, inputName] of [...converted].sort(([a], [b]) => a - b)) {
      const link = linksTo[index]
      if (link) {
        this.checkPrimitiveConnection(link, inputName, inputs)
        continue
      }
      const { name, config } = this.getInputConfig(
        node,
        inputName,
        seenInputs,
        inputs[inputName],
        { defaultInput: true }
      )
      this.nodeDef.input.required[name] = config
      this.newToOldWidgetMap[name] = { node, inputName }
      ;(this.oldToNewWidgetMap[node.index ?? -1] ??= {})[inputName] = name
      inputMap[inputName] = this.inputCount++
    }
  }

  processNodeOutputs(
    node: GroupNodeData,
    seenOutputs: Record<string, number>,
    def: ComfyNodeDef
  ) {
    const index = node.index ?? -1
    const mapping: Record<number, number> = (this.oldToNewOutputMap[index] = {})
    for (const [slot, type] of (def.output ?? []).entries()) {
      const custom = this.nodeData.config?.[index]?.output?.[slot]
      const internal =
        this.linksFrom[index]?.[slot] && !this.externalFrom[index]?.[slot]
      if (!(custom?.visible ?? !internal)) continue
      const outer = this.nodeDef.output.length
      mapping[slot] = outer
      this.newToOldOutputMap[outer] = { node, slot }
      this.nodeDef.output.push(type)
      this.nodeDef.output_is_list.push(def.output_is_list?.[slot] ?? false)
      const outputLabel = node.outputs?.find(
        (output) => output.name === def.output_name?.[slot]
      )?.label
      const label =
        custom?.name ??
        (typeof outputLabel === 'string' ? outputLabel : undefined) ??
        def.output_name?.[slot] ??
        (typeof type === 'string' ? type : `output_${slot}`)
      let name = label
      if (name in seenOutputs) {
        const prefix = `${node.title ?? node.type} `
        name = `${prefix}${label}`
        if (name in seenOutputs) name = `${prefix}${node.index} ${label}`
      }
      seenOutputs[name] = 1
      this.nodeDef.output_name.push(name)
    }
  }
}
