import { Alignment } from '@comfyorg/graph-model/globalEnums'
import { toNodeId } from '@comfyorg/graph-model/nodeId'
import type { TWidgetValue } from '@comfyorg/graph-model/widgets'
import { isWidgetValue } from '@comfyorg/graph-model/widgets'
import type {
  ComfyNode,
  ComfyWorkflowJSON,
} from '@comfyorg/graph-model/workflowSchema'
import {
  zComfyNode,
  zComfyWorkflow,
  zComfyWorkflow1,
} from '@comfyorg/graph-model/workflowSchema'
import type { ComfyNodeDef, InputSpec } from '@comfyorg/object-info-parser'
import { isComboInputSpec, zComfyNodeDef } from '@comfyorg/object-info-parser'
import { transformNodeDefV1ToV2 } from '@comfyorg/object-info-parser/migration'
import type {
  ReadOnlyRect,
  RectTuple,
} from '@comfyorg/shared-frontend-utils/geometry'
import { z } from 'zod'

import { isValueControlMode } from '@/core/graph/widgets/controlWidget'
import {
  GroupNodeConfig,
  isLegacyWidgetSpec,
} from '@/extensions/core/groupNode'
import { findNextAvailableId } from '@/lib/litegraph/src/idAllocation'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import {
  alignOutsideContainer,
  createBounds,
} from '@/lib/litegraph/src/measure'
import { migrateWidgetsValues } from '@/utils/litegraphUtil'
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
        z.unknown().optional(),
      ]),
    ),
    external: z.array(z.array(z.union([z.number(), z.string()]))).optional(),
    config: z
      .record(
        z.coerce.number(),
        z
          .object({
            input: z.record(z.string(), zPortConfig).optional(),
            output: z.record(z.coerce.number(), zPortConfig).optional(),
          })
          .passthrough(),
      )
      .optional(),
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
type Container = {
  nodes: ComfyNode[]
  links?: ComfyWorkflowJSON['links']
  floatingLinks?: ComfyWorkflowJSON['floatingLinks']
}
type Subgraphs = NonNullable<
  ComfyWorkflowJSON['definitions']
>['subgraphs'][number][]
type Port = { id: string; name: string; type: string; linkIds: number[] }

function controlWidgetName(
  name: string,
  prefix: unknown,
  explicit: unknown,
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
      controlled,
    ),
  ]
  if (isComboInputSpec(spec))
    names.push(
      typeof options.control_filter_list === 'string'
        ? options.control_filter_list
        : controlWidgetName(
            'control_filter_list',
            options.control_prefix,
            undefined,
          ),
    )
  return names
}

function widgetLayout(def: ComfyNodeDef): Layout[] {
  const result: Layout[] = []
  let offset = 0
  const inputs = {
    ...def.input?.required,
    ...def.input?.optional,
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
  def: ComfyNodeDef | undefined,
) {
  for (const [index, type] of (def?.output ?? []).entries()) {
    const outputs = (member.outputs ??= [])
    if (outputs[index]) continue
    const slotType = Array.isArray(type) ? 'COMBO' : type
    outputs[index] = {
      name: def?.output_name?.[index] ?? slotType,
      type: slotType,
      links: [],
    }
  }
}

function memberLayout(
  member: ComfyNode,
  schema: ComfyNodeDef | undefined,
): Layout[] | Failure {
  if (z.string().uuid().safeParse(member.type).success) return []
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
      reason: 'Duplicate widget names require positional occurrence identity',
    }
  const values = savedWidgetValues(member, layout, schema)
  if ('kind' in values) return values
  if (member.widgets_values && values.length !== names.length)
    return {
      kind: 'refused',
      reason: `Widget payload disagrees with schema: ${member.type}`,
    }
  member.widgets_values = values
  return layout
}

function savedWidgetValues(
  node: ComfyNode,
  layout: Layout[],
  schema: ComfyNodeDef,
): TWidgetValue[] | Failure {
  const names = layout.flatMap((item) => item.names)
  const named = z
    .record(z.string(), z.custom<TWidgetValue>(isWidgetValue))
    .safeParse(
      node.widgets_values_named ??
        (!Array.isArray(node.widgets_values) ? node.widgets_values : undefined),
    )
  if (LiteGraph.namedValuesRestore && named.success) {
    if (names.some((name) => !Object.hasOwn(named.data, name)))
      return {
        kind: 'refused',
        reason: `Incomplete named widgets: ${node.type}`,
      }
    return names.map((name) => named.data[name])
  }
  const inputs = getOrderedInputSpecs(
    schema,
    transformNodeDefV1ToV2(schema).inputs,
  )
  return migrateWidgetsValues(
    Object.fromEntries(inputs.map((input) => [input.name, input])),
    names.map((name) => ({ name })),
    Array.isArray(node.widgets_values) ? node.widgets_values : [],
  )
}

function normalizeNestedGroupInputs(
  data: Definition,
  defs: Partial<Record<string, ComfyNodeDef>>,
  plans: Map<string, Plan>,
) {
  for (const [index, member] of data.nodes.entries()) {
    const nested = plans.get(groupName(member.type, defs) ?? '')
    if (!nested) continue
    const linkedSlots = data.links
      .filter(([source, , target]) => source !== null && target === index)
      .map(([, , , slot]) => slot)
    const slots = removeUnlinkedGroupWidgetInputs(member, nested, linkedSlots)
    for (const link of data.links)
      if (link[2] === index) link[3] = slots[link[3]] ?? -1
  }
}

function planGroup(
  name: string,
  data: Definition,
  defs: Partial<Record<string, ComfyNodeDef>>,
): Plan | Failure {
  for (const member of data.nodes)
    completeMemberOutputs(member, defs[member.type])
  const invalidLink = validateMemberLinks(name, data)
  if (invalidLink) return invalidLink
  const config = new GroupNodeConfig(name, data, defs)
  config.build()
  const layouts: Layout[][] = []
  for (const [index, member] of data.nodes.entries()) {
    const layout = memberLayout(
      member,
      config.primitiveDefs[index] ?? defs[member.type],
    )
    if ('kind' in layout) return layout
    layouts.push(layout)
  }
  const outerLayout = widgetLayout(config.nodeDef)
  return { config, members: data.nodes, layouts, outerLayout }
}

export function migrateLegacyGroups(
  original: unknown,
  nodeDefs: Partial<Record<string, ComfyNodeDef>>,
):
  | { kind: 'unchanged' }
  | { kind: 'converted'; workflow: ComfyWorkflowJSON }
  | Failure {
  const inspection = inspectLegacyGroups(original, nodeDefs)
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
  const collected = collectContainers(workflow)
  if ('kind' in collected) return collected
  const plans = preparePlans(
    collected.containers,
    parsedGroups.data,
    nodeDefs,
    collected.subgraphs,
  )
  if ('kind' in plans) return plans
  return migrateContainers(workflow, collected.containers, plans, nodeDefs)
}

function collectContainers(
  workflow: ComfyWorkflowJSON,
): { containers: Container[]; subgraphs: Subgraphs } | Failure {
  const containers: Container[] = [workflow]
  const subgraphs: Subgraphs = []
  function visit(definitions: Subgraphs): Failure | undefined {
    for (const definition of definitions) {
      const parsed = zComfyWorkflow1
        .omit({ models: true })
        .safeParse(definition)
      if (!parsed.success)
        return {
          kind: 'refused',
          reason: 'Invalid existing subgraph',
        } satisfies Failure
      const container = Object.assign(definition, parsed.data)
      containers.push(container)
      subgraphs.push(definition)
      const failure = visit(container.definitions?.subgraphs ?? [])
      if (failure) return failure
    }
  }
  const invalidSubgraph = visit(workflow.definitions?.subgraphs ?? [])
  return invalidSubgraph ?? { containers, subgraphs }
}

function validateMemberLinks(
  name: string,
  group: Definition,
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
  nodeDefs: Partial<Record<string, ComfyNodeDef>>,
  subgraphs: Subgraphs,
): Map<string, Plan> | Failure {
  const defs: Partial<Record<string, ComfyNodeDef>> = {}
  const plans = new Map<string, Plan>()
  const visiting = new Set<string>()
  const ownedSubgraphs = new Map(
    subgraphs.map((definition) => [definition.id, definition]),
  )

  function prepareSchema(member: ComfyNode): Failure | undefined {
    const nestedName = groupName(member.type, nodeDefs)
    if (nestedName !== undefined) {
      const nested = prepare(nestedName)
      if ('kind' in nested) return nested
      defs[member.type] = nested.config.nodeDef
      return
    }
    if (member.type === 'PrimitiveNode') return
    const owned = ownedSubgraphs.get(member.type)
    if (owned) {
      defs[member.type] = {
        name: owned.id,
        display_name: owned.name,
        description: owned.description ?? '',
        category: 'subgraph',
        python_module: 'nodes',
        output_node: false,
        input: {
          required: Object.fromEntries(
            (owned.inputs ?? []).map((input) => [
              input.name,
              [input.type, { forceInput: true }],
            ]),
          ),
        },
        output: (owned.outputs ?? []).map((output) => output.type),
        output_name: (owned.outputs ?? []).map((output) => output.name),
      }
      return
    }
    if (z.string().uuid().safeParse(member.type).success)
      return {
        kind: 'refused',
        reason: 'Member subgraph definition is not owned by this workflow',
      }
    const parsed = zComfyNodeDef.safeParse(nodeDefs[member.type])
    if (!parsed.success)
      return {
        kind: 'refused',
        reason: `Missing or invalid schema: ${member.type}`,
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
    const data = structuredClone(group)
    normalizeNestedGroupInputs(data, nodeDefs, plans)
    const plan = planGroup(name, data, defs)
    if ('kind' in plan) return plan
    plans.set(name, plan)
    visiting.delete(name)
    return plan
  }
  for (const node of containers.flatMap((container) => container.nodes)) {
    const name = groupName(node.type, nodeDefs)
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
  outerValues: TWidgetValue[],
): Failure | undefined {
  const values = Array.isArray(member.widgets_values)
    ? [...member.widgets_values]
    : []
  for (const [innerName, outerName] of Object.entries(
    plan.config.oldToNewWidgetMap[index] ?? {},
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
  values: TWidgetValue[],
) {
  if (z.string().uuid().safeParse(member.type).success) return
  member.widgets_values = values
  if (member.type === 'PrimitiveNode' || groupName(member.type) !== undefined) {
    delete member.widgets_values_named
    return
  }
  member.widgets_values_named = Object.fromEntries(
    layout.flatMap((item) =>
      item.names.map((name, index) => [name, values[item.offset + index]]),
    ),
  )
  delete member.widgets_values
  member.properties = {
    ...member.properties,
    legacyGroupWidgetNames: layout.flatMap((item) => item.names),
  }
}

function instantiateMembers(
  plan: Plan,
  outerValues: TWidgetValue[],
  nextId: () => number,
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
  type: string | number | string[],
) => number

function connectMembers(
  plan: Plan,
  members: ComfyNode[],
  link: LinkWriter,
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
        reason: `Unknown internal link type: ${String(type)}`,
      }
    link(a, sourceSlot, b, targetSlot, slotType)
  }
}

function prepareInputMappings(
  plan: Plan,
  members: ComfyNode[],
  savedInputs: NonNullable<ComfyNode['inputs']>,
) {
  const mappings = Object.entries(plan.config.oldToNewInputMap).flatMap(
    ([index, mapping]) =>
      Object.entries(mapping ?? {}).map(([name, outerSlot]) => ({
        member: members[Number(index)],
        name,
        outerSlot,
      })),
  )
  const inputNames = Object.entries<InputSpec>(
    plan.config.nodeDef.input.required,
  )
    .filter(([, spec]) => !isLegacyWidgetSpec(spec) || spec[1]?.defaultInput)
    .map(([name]) => name)
  for (const input of savedInputs.filter(
    (input) =>
      input.widget && Object.hasOwn(plan.config.newToOldWidgetMap, input.name),
  )) {
    const widget = plan.config.newToOldWidgetMap[input.name]
    const index = widget.node.index ?? -1
    if (
      Object.hasOwn(plan.config.oldToNewInputMap[index] ?? {}, widget.inputName)
    )
      continue
    const member = members[index]
    const slots = (member.inputs ??= [])
    if (!slots.some(({ name }) => name === widget.inputName))
      slots.push({
        ...input,
        name: widget.inputName,
        widget: { name: widget.inputName },
        link: null,
      })
    mappings.push({
      member,
      name: widget.inputName,
      outerSlot: inputNames.length,
    })
    inputNames.push(input.name)
  }
  return { mappings, inputNames }
}

function alignInputBoundarySlots(
  inputNames: string[],
  savedInputs: NonNullable<ComfyNode['inputs']>,
  count: number,
): number[] | Failure {
  if (
    savedInputs.length &&
    (savedInputs.length !== count ||
      new Set(savedInputs.map(({ name }) => name)).size !== count)
  )
    return {
      kind: 'refused',
      reason: 'Saved group inputs disagree with the definition',
    }
  return inputNames.map((name, index) =>
    savedInputs.length > 1
      ? savedInputs.findIndex((input) => input.name === name)
      : index,
  )
}

function connectInput(
  { member, name }: ReturnType<typeof prepareInputMappings>['mappings'][number],
  boundarySlot: number,
  savedName: string | undefined,
  link: LinkWriter,
): Port | Failure {
  const innerSlot =
    member.type === 'Reroute'
      ? 0
      : (member.inputs?.findIndex((slot) => slot.name === name) ?? -1)
  const slot = member.inputs?.[innerSlot]
  if (!slot)
    return { kind: 'refused', reason: `Missing serialized input: ${name}` }
  return {
    id: createUuidv4(),
    name: savedName ?? name,
    type: String(slot.type),
    linkIds: [link(-10, boundarySlot, member, innerSlot, slot.type)],
  }
}

function connectInputs(
  plan: Plan,
  members: ComfyNode[],
  instance: ComfyNode,
  link: LinkWriter,
): Port[] | Failure {
  const inputs: Port[] = []
  const savedInputs = instance.inputs ?? []
  const { mappings, inputNames } = prepareInputMappings(
    plan,
    members,
    savedInputs,
  )
  const boundarySlots = alignInputBoundarySlots(
    inputNames,
    savedInputs,
    mappings.length,
  )
  if ('kind' in boundarySlots) return boundarySlots
  for (const { member, name, outerSlot } of mappings) {
    const boundarySlot =
      boundarySlots[outerSlot] < 0 && member.type === 'Reroute'
        ? savedInputs.findIndex((_, index) => !boundarySlots.includes(index))
        : boundarySlots[outerSlot]
    if (boundarySlot < 0 || inputs[boundarySlot])
      return { kind: 'refused', reason: `Unmapped saved input: ${name}` }
    boundarySlots[outerSlot] = boundarySlot
    const port = connectInput(
      { member, name, outerSlot },
      boundarySlot,
      savedInputs[boundarySlot]?.name,
      link,
    )
    if ('kind' in port) return port
    inputs[boundarySlot] = port
  }
  return inputs
}

function connectOutputs(
  plan: Plan,
  members: ComfyNode[],
  instance: ComfyNode,
  link: LinkWriter,
): Port[] | Failure {
  const outputs: Port[] = []
  for (const [outerSlot, mapping] of Object.entries(
    plan.config.newToOldOutputMap,
  )) {
    if (!mapping || mapping.node.index === undefined) continue
    const member = members[mapping.node.index]
    const slot = member.outputs?.[mapping.slot]
    if (!slot) return { kind: 'refused', reason: 'Missing serialized output' }
    outputs[Number(outerSlot)] = {
      id: createUuidv4(),
      name: instance.outputs?.[Number(outerSlot)]?.name ?? slot.name,
      type: String(slot.type),
      linkIds: [link(member, mapping.slot, -20, Number(outerSlot), slot.type)],
    }
  }
  return outputs
}

type ConvertedNode = { kind: 'node'; node: ComfyNode }

function convertNodes(
  nodes: ComfyNode[],
  convert: (node: ComfyNode) => ConvertedNode | Failure,
): Failure | undefined {
  for (let index = 0; index < nodes.length; index++) {
    const converted = convert(nodes[index])
    if (converted.kind === 'refused') return converted
    nodes[index] = converted.node
  }
}

function removeUnlinkedGroupWidgetInputs(
  instance: ComfyNode,
  plan: Plan,
  linkedSlots: number[] = [],
) {
  const saved = instance.inputs ?? []
  const retained = saved.filter((input, slot) => {
    const widget = plan.config.newToOldWidgetMap[input.name]
    return (
      input.link != null ||
      linkedSlots.includes(slot) ||
      !input.widget ||
      !Object.hasOwn(plan.config.newToOldWidgetMap, input.name) ||
      Object.hasOwn(
        plan.config.oldToNewInputMap[widget.node.index ?? -1] ?? {},
        widget.inputName,
      )
    )
  })
  instance.inputs = retained
  return saved.map((input) => retained.indexOf(input))
}

function remapGroupInputLinks(
  instance: ComfyNode,
  slots: number[],
  parentLinks: ReadonlyArray<NonNullable<Container['links']>[number]>,
) {
  for (const link of parentLinks) {
    const targetId = Array.isArray(link) ? link[3] : link.target_id
    if (toNodeId(targetId) !== toNodeId(instance.id)) continue
    const slot = Array.isArray(link) ? link[4] : link.target_slot
    const targetSlot = slots[slot] ?? slot
    if (Array.isArray(link)) link[4] = targetSlot
    else link.target_slot = targetSlot
  }
}

function validateParentLinks(
  instance: ComfyNode,
  name: string,
  plan: Plan,
  parentLinks: ReadonlyArray<NonNullable<Container['links']>[number]>,
): Failure | undefined {
  for (const link of parentLinks) {
    const { origin_id, origin_slot, target_id, target_slot } = Array.isArray(
      link,
    )
      ? {
          origin_id: link[1],
          origin_slot: link[2],
          target_id: link[3],
          target_slot: link[4],
        }
      : link
    if (
      toNodeId(origin_id) === toNodeId(instance.id) &&
      !plan.config.newToOldOutputMap[origin_slot]
    )
      return {
        kind: 'refused',
        reason: `Unmapped parent output: ${name}:${origin_slot}`,
      }
    if (
      toNodeId(target_id) === toNodeId(instance.id) &&
      !instance.inputs?.[target_slot]
    )
      return {
        kind: 'refused',
        reason: `Unmapped parent input: ${name}:${target_slot}`,
      }
  }
}

function migrateContainers(
  workflow: ComfyWorkflowJSON,
  containers: Container[],
  plans: Map<string, Plan>,
  nodeDefs: Partial<Record<string, ComfyNodeDef>>,
): { kind: 'converted'; workflow: ComfyWorkflowJSON } | Failure {
  const usedNodes = new Set(
    containers.flatMap(({ nodes }) => nodes.map(({ id }) => Number(id))),
  )
  const allLinks = containers.flatMap(({ links = [], floatingLinks = [] }) => [
    ...links,
    ...floatingLinks,
  ])
  const usedLinks = new Set(
    allLinks.map((link) => (Array.isArray(link) ? link[0] : link.id)),
  )
  let nextNode = Math.max(
    0,
    ...containers
      .flatMap((container) => container.nodes)
      .map(({ id }) => (typeof id === 'number' ? id : 0)),
  )
  let nextLink = Math.max(0, ...usedLinks)
  const definitions: NonNullable<
    ComfyWorkflowJSON['definitions']
  >['subgraphs'] = [...(workflow.definitions?.subgraphs ?? [])]
  function convert(
    instance: ComfyNode,
    parentLinks: NonNullable<Container['links']>,
    floatingLinks: Container['floatingLinks'] = [],
  ): ConvertedNode | Failure {
    const name = groupName(instance.type, nodeDefs)
    if (name === undefined) return { kind: 'node', node: instance }
    const plan = plans.get(name)
    if (!plan) return { kind: 'refused', reason: `Unprepared group: ${name}` }
    const linkedSlots = floatingLinks.flatMap((link) =>
      toNodeId(link.target_id) === toNodeId(instance.id)
        ? [link.target_slot]
        : [],
    )
    const slots = removeUnlinkedGroupWidgetInputs(instance, plan, linkedSlots)
    const links = [...parentLinks, ...floatingLinks]
    remapGroupInputLinks(instance, slots, links)
    const converted = convertGroup(instance, name, plan)
    if (converted.kind === 'refused') return converted
    return validateParentLinks(converted.node, name, plan, links) ?? converted
  }

  function convertGroup(
    instance: ComfyNode,
    name: string,
    plan: Plan,
  ): ConvertedNode | Failure {
    const expected = plan.outerLayout.reduce(
      (n, item) => n + item.names.length,
      0,
    )
    const values = savedWidgetValues(
      instance,
      plan.outerLayout,
      plan.config.nodeDef,
    )
    if ('kind' in values) return values
    if (values.length !== expected)
      return { kind: 'refused', reason: `Ambiguous outer widgets: ${name}` }
    const members = instantiateMembers(plan, values, () => {
      nextNode = findNextAvailableId(usedNodes, nextNode + 1)
      usedNodes.add(nextNode)
      return nextNode
    })
    if ('kind' in members) return members
    const links: NonNullable<z.infer<typeof zComfyWorkflow1>['links']> = []
    function link(
      origin: ComfyNode | number,
      originSlot: number,
      target: ComfyNode | number,
      targetSlot: number,
      type: string | number | string[],
    ) {
      const id = findNextAvailableId(usedLinks, nextLink + 1)
      nextLink = id
      usedLinks.add(id)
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
        type,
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
      convert(member, links),
    )
    if (invalidNested) return invalidNested
    const id = createUuidv4()
    const bounds: ReadOnlyRect = createBounds(
      members.map(({ pos, size }) => ({
        boundingRect: [pos[0], pos[1], size[0], size[1]] satisfies RectTuple,
      })),
      0,
    ) ?? [0, 0, 0, 0]
    const inputBounds: RectTuple = [0, 0, 75, 100]
    const outputBounds: RectTuple = [0, 0, 75, 100]
    alignOutsideContainer(inputBounds, Alignment.MidLeft, bounds, [50, 0])
    alignOutsideContainer(outputBounds, Alignment.MidRight, bounds, [50, 0])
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
        lastRerouteId: 0,
      },
      nodes: members,
      links,
      inputs,
      outputs,
      widgets: [],
      groups: [],
      inputNode: {
        id: -10,
        bounding: inputBounds,
      },
      outputNode: {
        id: -20,
        bounding: outputBounds,
      },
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
          link: instance.inputs?.[index]?.link ?? null,
        })),
        outputs: outputs.map((slot, index) => ({
          ...instance.outputs?.[index],
          name: slot.name,
          type: slot.type,
          links: instance.outputs?.[index]?.links ?? [],
        })),
      },
    }
  }
  for (const container of containers) {
    const failure = convertNodes(container.nodes, (node) =>
      convert(node, container.links ?? [], container.floatingLinks),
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
  nextLink: number,
) {
  if (workflow.version === 1 && 'state' in workflow) {
    const state = zComfyWorkflow1.shape.state.parse(workflow.state)
    workflow.state = {
      ...state,
      lastNodeId: Math.max(state.lastNodeId, nextNode),
      lastLinkId: Math.max(state.lastLinkId, nextLink),
    }
  } else {
    workflow.last_node_id = Math.max(
      typeof workflow.last_node_id === 'number' ? workflow.last_node_id : 0,
      nextNode,
    )
    workflow.last_link_id = Math.max(
      typeof workflow.last_link_id === 'number' ? workflow.last_link_id : 0,
      nextLink,
    )
  }
}

function groupName(
  type: string,
  nodeDefs: Partial<Record<string, ComfyNodeDef>> = {},
): string | undefined {
  return type.startsWith('workflow>') ||
    (type.startsWith('workflow/') &&
      !nodeDefs[type] &&
      !Object.hasOwn(LiteGraph.registered_node_types, type))
    ? type.slice(9)
    : undefined
}

function inspectLegacyGroups(
  value: unknown,
  nodeDefs: Partial<Record<string, ComfyNodeDef>>,
  ancestors = new WeakSet<object>(),
): { legacy: boolean; cyclic: boolean } {
  if (typeof value !== 'object' || value === null)
    return { legacy: false, cyclic: false }
  if (ancestors.has(value)) return { legacy: false, cyclic: true }
  const container = z.record(z.string(), z.unknown()).safeParse(value)
  if (!container.success) return { legacy: false, cyclic: false }
  ancestors.add(value)
  let legacy = containsLegacyNode(container.data.nodes, nodeDefs)
  let cyclic = false
  const definitions = z
    .object({ subgraphs: z.array(z.unknown()) })
    .safeParse(container.data.definitions)
  for (const definition of definitions.success
    ? definitions.data.subgraphs
    : []) {
    const result = inspectLegacyGroups(definition, nodeDefs, ancestors)
    legacy ||= result.legacy
    cyclic ||= result.cyclic
  }
  ancestors.delete(value)
  return { legacy, cyclic }
}

function containsLegacyNode(
  value: unknown,
  nodeDefs: Partial<Record<string, ComfyNodeDef>>,
): boolean {
  const nodes = z.array(z.unknown()).safeParse(value)
  return (
    nodes.success &&
    nodes.data.some((node) => {
      const parsed = z.object({ type: z.string() }).safeParse(node)
      return (
        parsed.success && groupName(parsed.data.type, nodeDefs) !== undefined
      )
    })
  )
}
