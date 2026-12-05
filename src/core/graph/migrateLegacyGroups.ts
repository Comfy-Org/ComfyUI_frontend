import type { ComfyNodeDef, InputSpec } from '@comfyorg/object-info-parser'
import { isComboInputSpec, zComfyNodeDef } from '@comfyorg/object-info-parser'
import { transformNodeDefV1ToV2 } from '@comfyorg/object-info-parser/migration'
import { z } from 'zod'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { TWidgetValue } from '@comfyorg/graph-model/widgets'
import type {
  ComfyNode,
  ComfyWorkflowJSON
} from '@comfyorg/graph-model/workflowSchema'
import {
  zComfyNode,
  zComfyWorkflow,
  zComfyWorkflow1
} from '@comfyorg/graph-model/workflowSchema'
import {
  GroupNodeConfig,
  isLegacyWidgetSpec
} from '@/extensions/core/groupNode'
import { isValueControlMode } from '@/core/graph/widgets/controlWidget'
import { createUuidv4 } from '@/utils/uuid'
import { getOrderedInputSpecs } from '@/workbench/utils/nodeDefOrderingUtil'

const zPortConfig = z
  .object({ name: z.string().optional(), visible: z.boolean().optional() })
  .passthrough()
const zGroupDefinition = z
  .object({
    nodes: z.array(zComfyNode),
    links: z.array(
      z.tuple([
        z.number().int().nonnegative().nullable(),
        z.number().int().nonnegative(),
        z.number().int().nonnegative(),
        z.number().int().nonnegative(),
        z.union([z.number(), z.string()]),
        z.unknown().optional()
      ])
    ),
    external: z.array(z.array(z.union([z.number(), z.string()]))).optional(),
    config: z
      .record(
        z.coerce.number(),
        z
          .object({
            input: z.record(z.string(), zPortConfig).optional(),
            output: z.record(z.coerce.number(), zPortConfig).optional()
          })
          .passthrough()
      )
      .optional()
  })
  .passthrough()
type Definition = z.infer<typeof zGroupDefinition>
type Failure = { kind: 'refused'; reason: string }
type Layout = { name: string; offset: number; names: string[] }
type Plan = {
  config: GroupNodeConfig
  members: ComfyNode[]
  layouts: Layout[][]
  outerLayout: Layout[]
}
type Container = { nodes: ComfyNode[]; links?: ComfyWorkflowJSON['links'] }
type Subgraphs = NonNullable<ComfyWorkflowJSON['definitions']>['subgraphs']
type Port = { id: string; name: string; type: string; linkIds: number[] }

function controlWidgetName(
  name: string,
  prefix: unknown,
  explicit: unknown
): string {
  if (
    typeof explicit === 'string' &&
    explicit.trim() &&
    !isValueControlMode(explicit)
  )
    return explicit
  return prefix ? `${prefix} ${name}` : name
}

function widgetNames(name: string, spec: InputSpec): string[] {
  const options = spec[1] ?? {}
  const controlled =
    options.control_after_generate ??
    (spec[0] === 'INT' && ['seed', 'noise_seed'].includes(name))
  const hasControl = Boolean(controlled)
  if (!hasControl) return [name]
  const names = [
    name,
    controlWidgetName(
      'control_after_generate',
      options.control_prefix,
      controlled
    )
  ]
  if (isComboInputSpec(spec))
    names.push(
      typeof options.control_filter_list === 'string'
        ? options.control_filter_list
        : controlWidgetName(
            'control_filter_list',
            options.control_prefix,
            undefined
          )
    )
  return names
}

function widgetLayout(def: ComfyNodeDef): Layout[] {
  const result: Layout[] = []
  let offset = 0
  const inputs = {
    ...def.input?.required,
    ...def.input?.optional
  }
  const ordered = getOrderedInputSpecs(def, transformNodeDefV1ToV2(def).inputs)
  for (const { name } of ordered) {
    const spec = inputs[name]
    if (!isLegacyWidgetSpec(spec)) continue
    const names = widgetNames(name, spec)
    result.push({ name, offset, names })
    offset += names.length
  }
  return result
}

function completeMemberOutputs(
  member: ComfyNode,
  def: ComfyNodeDef | undefined
) {
  for (const [index, type] of (def?.output ?? []).entries()) {
    const outputs = (member.outputs ??= [])
    if (outputs[index]) continue
    const slotType = Array.isArray(type) ? 'COMBO' : type
    outputs[index] = {
      name: def?.output_name?.[index] ?? slotType,
      type: slotType,
      links: []
    }
  }
}

function memberLayout(
  member: ComfyNode,
  schema: ComfyNodeDef | undefined
): Layout[] | Failure {
  if (!schema)
    return { kind: 'refused', reason: `Unknown member schema: ${member.type}` }
  const layout = widgetLayout(schema)
  const names = layout.flatMap((item) => item.names)
  if (
    groupName(member.type) === undefined &&
    new Set(names).size !== names.length
  )
    return {
      kind: 'refused',
      reason: 'Duplicate widget names require positional occurrence identity'
    }
  if (
    member.widgets_values &&
    (!Array.isArray(member.widgets_values) ||
      member.widgets_values.length !== names.length)
  )
    return {
      kind: 'refused',
      reason: `Widget payload disagrees with schema: ${member.type}`
    }
  return layout
}

function planGroup(
  name: string,
  definition: Definition,
  defs: Partial<Record<string, ComfyNodeDef>>
): Plan | Failure {
  const data = structuredClone(definition)
  for (const member of data.nodes)
    completeMemberOutputs(member, defs[member.type])
  const config = new GroupNodeConfig(name, data, defs)
  config.build()
  const layouts: Layout[][] = []
  for (const [index, member] of data.nodes.entries()) {
    const layout = memberLayout(
      member,
      config.primitiveDefs[index] ?? defs[member.type]
    )
    if ('kind' in layout) return layout
    layouts.push(layout)
  }
  const outerLayout = widgetLayout(config.nodeDef)
  return { config, members: data.nodes, layouts, outerLayout }
}

export function migrateLegacyGroups(
  original: unknown,
  nodeDefs: Partial<Record<string, ComfyNodeDef>>
):
  | { kind: 'unchanged' }
  | { kind: 'converted'; workflow: ComfyWorkflowJSON }
  | Failure {
  const inspection = inspectLegacyGroups(original)
  if (!inspection.legacy) return { kind: 'unchanged' }
  if (inspection.cyclic)
    return { kind: 'refused', reason: 'Cyclic subgraph definitions' }
  const version = z.object({ version: z.number() }).safeParse(original)
  const parsed = (
    version.success && version.data.version === 1
      ? zComfyWorkflow1.omit({ models: true })
      : zComfyWorkflow.omit({ models: true })
  ).safeParse(original)
  if (!parsed.success)
    return { kind: 'refused', reason: 'Invalid legacy workflow' }
  const workflow = structuredClone(parsed.data)
  const parsedGroups = z
    .record(z.string(), zGroupDefinition)
    .safeParse(workflow.extra?.groupNodes)
  if (!parsedGroups.success)
    return { kind: 'refused', reason: 'Invalid legacy group definitions' }
  const containers = collectContainers(workflow)
  if ('kind' in containers) return containers
  const plans = preparePlans(containers, parsedGroups.data, nodeDefs)
  if ('kind' in plans) return plans
  return migrateContainers(workflow, containers, plans)
}

function collectContainers(workflow: ComfyWorkflowJSON): Container[] | Failure {
  const containers: Container[] = [workflow]
  function visit(definitions: Subgraphs): Failure | undefined {
    for (const definition of definitions) {
      const parsed = zComfyWorkflow1
        .omit({ models: true })
        .safeParse(definition)
      if (!parsed.success)
        return {
          kind: 'refused',
          reason: 'Invalid existing subgraph'
        } satisfies Failure
      const container = Object.assign(definition, parsed.data)
      containers.push(container)
      const failure = visit(container.definitions?.subgraphs ?? [])
      if (failure) return failure
    }
  }
  const invalidSubgraph = visit(workflow.definitions?.subgraphs ?? [])
  return invalidSubgraph ?? containers
}

function validateMemberLinks(
  name: string,
  group: Definition
): Failure | undefined {
  const targets = new Set<string>()
  for (const [source, sourceSlot, target, targetSlot] of group.links) {
    if (source === null) continue
    if (
      !group.nodes[source]?.outputs?.[sourceSlot] ||
      !group.nodes[target]?.inputs?.[targetSlot]
    )
      return { kind: 'refused', reason: `Invalid member link: ${name}` }
    const endpoint = `${target}:${targetSlot}`
    if (targets.has(endpoint))
      return { kind: 'refused', reason: `Duplicate member link: ${name}` }
    targets.add(endpoint)
  }
}

function preparePlans(
  containers: Container[],
  groups: Partial<Record<string, Definition>>,
  nodeDefs: Partial<Record<string, ComfyNodeDef>>
): Map<string, Plan> | Failure {
  const defs: Partial<Record<string, ComfyNodeDef>> = {}
  const plans = new Map<string, Plan>()
  const visiting = new Set<string>()

  function prepareSchema(member: ComfyNode): Failure | undefined {
    const nestedName = groupName(member.type)
    if (nestedName !== undefined) {
      const nested = prepare(nestedName)
      if ('kind' in nested) return nested
      defs[member.type] = nested.config.nodeDef
      return
    }
    if (member.type === 'PrimitiveNode') return
    const parsed = zComfyNodeDef.safeParse(nodeDefs[member.type])
    if (!parsed.success)
      return {
        kind: 'refused',
        reason: `Missing or invalid schema: ${member.type}`
      }
    defs[member.type] = parsed.data
  }

  function prepare(name: string): Plan | Failure {
    const cached = plans.get(name)
    if (cached) return cached
    const group = Object.hasOwn(groups, name) ? groups[name] : undefined
    if (!group || visiting.has(name))
      return { kind: 'refused', reason: `Missing or cyclic group: ${name}` }
    visiting.add(name)
    for (const member of group.nodes) {
      const failure = prepareSchema(member)
      if (failure) return failure
    }
    const invalidLink = validateMemberLinks(name, group)
    if (invalidLink) return invalidLink
    const plan = planGroup(name, group, defs)
    if ('kind' in plan) return plan
    plans.set(name, plan)
    visiting.delete(name)
    return plan
  }
  for (const node of containers.flatMap((container) => container.nodes)) {
    const name = groupName(node.type)
    if (name === undefined) continue
    const plan = prepare(name)
    if ('kind' in plan) return plan
  }
  return plans
}

function applyMemberWidgets(
  member: ComfyNode,
  index: number,
  plan: Plan,
  outerValues: TWidgetValue[]
): Failure | undefined {
  const values = Array.isArray(member.widgets_values)
    ? [...member.widgets_values]
    : []
  for (const [innerName, outerName] of Object.entries(
    plan.config.oldToNewWidgetMap[index] ?? {}
  )) {
    if (!outerName) continue
    const inner = plan.layouts[index].find(({ name }) => name === innerName)
    const outer = plan.outerLayout.find(({ name }) => name === outerName)
    if (!inner || !outer)
      return { kind: 'refused', reason: `Unmapped widget: ${outerName}` }
    for (let j = 0; j < inner.names.length; j++)
      values[inner.offset + j] = outerValues[outer.offset + j]
  }
  storeMemberWidgets(member, plan.layouts[index], values)
}

function storeMemberWidgets(
  member: ComfyNode,
  layout: Layout[],
  values: TWidgetValue[]
) {
  member.widgets_values = values
  member.widgets_values_named = Object.fromEntries(
    layout.flatMap((item) =>
      item.names.map((name, index) => [name, values[item.offset + index]])
    )
  )
  if (member.type === 'PrimitiveNode') delete member.widgets_values_named
  else if (groupName(member.type) === undefined) {
    delete member.widgets_values
    member.properties = {
      ...member.properties,
      legacyGroupWidgetNames: layout.flatMap((item) => item.names)
    }
  }
}

function instantiateMembers(
  plan: Plan,
  outerValues: TWidgetValue[],
  nextId: () => number
): ComfyNode[] | Failure {
  const members = structuredClone(plan.members)
  for (const [index, member] of members.entries()) {
    member.id = nextId()
    const failure = applyMemberWidgets(member, index, plan, outerValues)
    if (failure) return failure
    for (const input of member.inputs ?? []) input.link = null
    for (const output of member.outputs ?? []) output.links = []
  }
  return members
}

type LinkWriter = (
  origin: ComfyNode | number,
  originSlot: number,
  target: ComfyNode | number,
  targetSlot: number,
  type: string | number | string[]
) => number

function connectMembers(
  plan: Plan,
  members: ComfyNode[],
  link: LinkWriter
): Failure | undefined {
  for (const [source, sourceSlot, target, targetSlot, , type] of plan.config
    .nodeData.links) {
    if (source === null) continue
    const a = members[source]
    const b = members[target]
    const slotType = a.outputs?.[sourceSlot]?.type
    if (slotType === undefined)
      return {
        kind: 'refused',
        reason: `Unknown internal link type: ${String(type)}`
      }
    link(a, sourceSlot, b, targetSlot, slotType)
  }
}

function connectInputs(
  plan: Plan,
  members: ComfyNode[],
  instance: ComfyNode,
  link: LinkWriter
): Port[] | Failure {
  const inputs: Port[] = []
  const mappings = Object.entries(plan.config.oldToNewInputMap).flatMap(
    ([index, mapping]) =>
      Object.entries(mapping ?? {}).map(([name, outerSlot]) => ({
        member: members[Number(index)],
        name,
        outerSlot
      }))
  )
  for (const { member, name, outerSlot } of mappings) {
    const innerSlot =
      member.inputs?.findIndex((slot) => slot.name === name) ?? -1
    const slot = member.inputs?.[innerSlot]
    if (!slot || typeof outerSlot !== 'number')
      return { kind: 'refused', reason: `Missing serialized input: ${name}` }
    const ids = [link(-10, outerSlot, member, innerSlot, slot.type)]
    inputs[outerSlot] = {
      id: createUuidv4(),
      name: instance.inputs?.[outerSlot]?.name ?? name,
      type: String(slot.type),
      linkIds: ids
    }
  }
  return inputs
}

function connectOutputs(
  plan: Plan,
  members: ComfyNode[],
  instance: ComfyNode,
  link: LinkWriter
): Port[] | Failure {
  const outputs: Port[] = []
  for (const [outerSlot, mapping] of Object.entries(
    plan.config.newToOldOutputMap
  )) {
    if (!mapping || mapping.node.index === undefined) continue
    const member = members[mapping.node.index]
    const slot = member.outputs?.[mapping.slot]
    if (!slot) return { kind: 'refused', reason: 'Missing serialized output' }
    outputs[Number(outerSlot)] = {
      id: createUuidv4(),
      name: instance.outputs?.[Number(outerSlot)]?.name ?? slot.name,
      type: String(slot.type),
      linkIds: [link(member, mapping.slot, -20, Number(outerSlot), slot.type)]
    }
  }
  return outputs
}

type ConvertedNode = { kind: 'node'; node: ComfyNode }

function convertNodes(
  nodes: ComfyNode[],
  convert: (node: ComfyNode) => ConvertedNode | Failure
): Failure | undefined {
  for (let index = 0; index < nodes.length; index++) {
    const converted = convert(nodes[index])
    if (converted.kind === 'refused') return converted
    nodes[index] = converted.node
  }
}

function migrateContainers(
  workflow: ComfyWorkflowJSON,
  containers: Container[],
  plans: Map<string, Plan>
): { kind: 'converted'; workflow: ComfyWorkflowJSON } | Failure {
  let nextNode = Math.max(
    0,
    ...containers
      .flatMap((container) => container.nodes)
      .map(({ id }) => (typeof id === 'number' ? id : 0))
  )
  let nextLink = Math.max(
    0,
    ...containers.flatMap((container) =>
      (container.links ?? []).map((link) =>
        Array.isArray(link) ? link[0] : link.id
      )
    )
  )
  const definitions: NonNullable<
    ComfyWorkflowJSON['definitions']
  >['subgraphs'] = [...(workflow.definitions?.subgraphs ?? [])]
  function convert(
    instance: ComfyNode,
    parentLinks: NonNullable<Container['links']>
  ): ConvertedNode | Failure {
    const name = groupName(instance.type)
    if (name === undefined) return { kind: 'node', node: instance }
    const plan = plans.get(name)
    if (!plan) return { kind: 'refused', reason: `Unprepared group: ${name}` }
    const inputSlots = new Set(
      Object.values(plan.config.oldToNewInputMap).flatMap((mapping) =>
        Object.values(mapping ?? {})
      )
    )
    for (const link of parentLinks) {
      const { origin_id, origin_slot, target_id, target_slot } = Array.isArray(
        link
      )
        ? {
            origin_id: link[1],
            origin_slot: link[2],
            target_id: link[3],
            target_slot: link[4]
          }
        : link
      if (
        toNodeId(origin_id) === toNodeId(instance.id) &&
        !plan.config.newToOldOutputMap[origin_slot]
      )
        return {
          kind: 'refused',
          reason: `Unmapped parent output: ${name}:${origin_slot}`
        }
      if (
        toNodeId(target_id) === toNodeId(instance.id) &&
        !inputSlots.has(target_slot)
      )
        return {
          kind: 'refused',
          reason: `Unmapped parent input: ${name}:${target_slot}`
        }
    }
    return convertGroup(instance, name, plan)
  }

  function convertGroup(
    instance: ComfyNode,
    name: string,
    plan: Plan
  ): ConvertedNode | Failure {
    const expected = plan.outerLayout.reduce(
      (n, item) => n + item.names.length,
      0
    )
    const values = instance.widgets_values ?? []
    if (!Array.isArray(values) || values.length !== expected)
      return { kind: 'refused', reason: `Ambiguous outer widgets: ${name}` }
    const members = instantiateMembers(plan, values, () => ++nextNode)
    if ('kind' in members) return members
    const links: NonNullable<z.infer<typeof zComfyWorkflow1>['links']> = []
    function link(
      origin: ComfyNode | number,
      originSlot: number,
      target: ComfyNode | number,
      targetSlot: number,
      type: string | number | string[]
    ) {
      const id = ++nextLink
      const source: Pick<ComfyNode, 'id' | 'outputs'> =
        typeof origin === 'number' ? { id: origin } : origin
      const destination: Pick<ComfyNode, 'id' | 'inputs'> =
        typeof target === 'number' ? { id: target } : target
      links.push({
        id,
        origin_id: source.id,
        origin_slot: originSlot,
        target_id: destination.id,
        target_slot: targetSlot,
        type
      })
      const output = source.outputs?.[originSlot]
      const input = destination.inputs?.[targetSlot]
      if (output) (output.links ??= []).push(id)
      if (input) input.link = id
      return id
    }
    const invalidLink = connectMembers(plan, members, link)
    if (invalidLink) return invalidLink
    const inputs = connectInputs(plan, members, instance, link)
    if ('kind' in inputs) return inputs
    const outputs = connectOutputs(plan, members, instance, link)
    if ('kind' in outputs) return outputs
    const invalidNested = convertNodes(members, (member) =>
      convert(member, links)
    )
    if (invalidNested) return invalidNested
    const id = createUuidv4()
    definitions.push({
      id,
      name,
      version: 1,
      revision: 0,
      config: {},
      state: {
        lastNodeId: nextNode,
        lastLinkId: nextLink,
        lastGroupId: 0,
        lastRerouteId: 0
      },
      nodes: members,
      links,
      inputs,
      outputs,
      widgets: [],
      groups: [],
      inputNode: { id: -10, bounding: [0, 0, 75, 100] },
      outputNode: { id: -20, bounding: [700, 0, 75, 100] }
    })
    return {
      kind: 'node',
      node: {
        ...instance,
        type: id,
        widgets_values: [],
        widgets_values_named: {},
        inputs: inputs.map((slot, index) => ({
          ...instance.inputs?.[index],
          name: slot.name,
          type: slot.type,
          link: instance.inputs?.[index]?.link ?? null
        })),
        outputs: outputs.map((slot, index) => ({
          ...instance.outputs?.[index],
          name: slot.name,
          type: slot.type,
          links: instance.outputs?.[index]?.links ?? []
        }))
      }
    }
  }
  for (const container of containers) {
    const failure = convertNodes(container.nodes, (node) =>
      convert(node, container.links ?? [])
    )
    if (failure) return failure
  }
  workflow.definitions = { ...workflow.definitions, subgraphs: definitions }
  if (workflow.extra) delete workflow.extra.groupNodes
  updateWorkflowIds(workflow, nextNode, nextLink)
  return { kind: 'converted', workflow }
}

function updateWorkflowIds(
  workflow: ComfyWorkflowJSON,
  nextNode: number,
  nextLink: number
) {
  if (workflow.version === 1 && 'state' in workflow) {
    const state = zComfyWorkflow1.shape.state.parse(workflow.state)
    workflow.state = {
      ...state,
      lastNodeId: Math.max(state.lastNodeId, nextNode),
      lastLinkId: Math.max(state.lastLinkId, nextLink)
    }
  } else {
    workflow.last_node_id = Math.max(
      typeof workflow.last_node_id === 'number' ? workflow.last_node_id : 0,
      nextNode
    )
    workflow.last_link_id = Math.max(
      typeof workflow.last_link_id === 'number' ? workflow.last_link_id : 0,
      nextLink
    )
  }
}

function groupName(type: string): string | undefined {
  return type.startsWith('workflow>') || type.startsWith('workflow/')
    ? type.slice(9)
    : undefined
}

function inspectLegacyGroups(
  value: unknown,
  ancestors = new WeakSet<object>()
): { legacy: boolean; cyclic: boolean } {
  if (typeof value !== 'object' || value === null)
    return { legacy: false, cyclic: false }
  if (ancestors.has(value)) return { legacy: false, cyclic: true }
  const container = z.record(z.string(), z.unknown()).safeParse(value)
  if (!container.success) return { legacy: false, cyclic: false }
  ancestors.add(value)
  let legacy = containsLegacyNode(container.data.nodes)
  let cyclic = false
  const definitions = z
    .object({ subgraphs: z.array(z.unknown()) })
    .safeParse(container.data.definitions)
  for (const definition of definitions.success
    ? definitions.data.subgraphs
    : []) {
    const result = inspectLegacyGroups(definition, ancestors)
    legacy ||= result.legacy
    cyclic ||= result.cyclic
  }
  ancestors.delete(value)
  return { legacy, cyclic }
}

function containsLegacyNode(value: unknown): boolean {
  const nodes = z.array(z.unknown()).safeParse(value)
  return (
    nodes.success &&
    nodes.data.some((node) => {
      const parsed = z.object({ type: z.string() }).safeParse(node)
      return parsed.success && groupName(parsed.data.type) !== undefined
    })
  )
}
