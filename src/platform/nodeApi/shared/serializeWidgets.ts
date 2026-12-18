import { onGraphIntent } from '@/lib/litegraph/src/graphIntents'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'

import { invalidArgument } from './invalidArgument'

interface Choice {
  readonly serialize: boolean
}

const choices = new Map<string, Choice[]>()
let stopHearingAdds: (() => void) | undefined

/** True if `nodeClass` says its widget values are the user's content, which must always be saved. */
export function holdsUserContent(nodeClass: object): boolean {
  return Reflect.get(nodeClass, 'widgetsHoldUserContent') === true
}

function typeHoldsUserContent(type: string): boolean {
  const nodeClass = Object.hasOwn(LiteGraph.registered_node_types, type)
    ? LiteGraph.registered_node_types[type]
    : undefined
  return nodeClass !== undefined && holdsUserContent(nodeClass)
}

function typeNames(nodeTypes: unknown): readonly string[] | undefined {
  const names = typeof nodeTypes === 'string' ? [nodeTypes] : nodeTypes
  if (!Array.isArray(names) || names.length === 0) return undefined
  return names.every((name) => typeof name === 'string' && name !== '')
    ? [...names]
    : undefined
}

/** The type names a choice to save or not save widgets names; throws for a bad argument. */
export function checkedSerializeChoice(
  member: string,
  nodeTypes: unknown,
  serialize: unknown
): readonly string[] {
  const types = typeNames(nodeTypes)
  if (!types) {
    throw invalidArgument(
      member,
      'a node type name or a non-empty list of them',
      nodeTypes
    )
  }
  if (typeof serialize !== 'boolean') {
    throw invalidArgument(member, 'a boolean', serialize)
  }
  return types
}

/** The refusal of a choice to stop saving a type of `types` whose widget values are the user's content; `undefined` for any other choice. */
export function userContentRefusal(
  member: string,
  types: readonly string[],
  { serialize }: Choice,
  holds: (type: string) => boolean = typeHoldsUserContent
): TypeError | undefined {
  const kept = serialize ? undefined : types.find(holds)
  return kept === undefined
    ? undefined
    : invalidArgument(
        member,
        'a type whose widget values are not the user’s content, to stop saving them',
        kept
      )
}

function apply(node: LGraphNode): void {
  const chosen = choices.get(node.type)?.at(-1)
  if (!chosen) return
  if (!chosen.serialize && holdsUserContent(node.constructor)) return
  node.serialize_widgets = chosen.serialize
}

function remove(types: readonly string[], choice: Choice): void {
  for (const type of types) {
    const list = choices.get(type)?.filter((kept) => kept !== choice)
    if (list?.length) choices.set(type, list)
    else choices.delete(type)
  }
  if (choices.size === 0) {
    stopHearingAdds?.()
    stopHearingAdds = undefined
  }
}

/** Sets `serialize_widgets` on each node of `types` as it joins a graph, the latest choice for a type winning; returns its removal, which leaves existing nodes as they are. */
export function chooseSerializeWidgets(
  types: readonly string[],
  { serialize }: Choice
): () => void {
  const choice: Choice = { serialize }
  for (const type of types)
    choices.set(type, [...(choices.get(type) ?? []), choice])
  stopHearingAdds ??= onGraphIntent((intent) => {
    if (intent.type === 'add_node') apply(intent.node)
  })
  let active = true
  return () => {
    if (!active) return
    active = false
    remove(types, choice)
  }
}
