import { isSavableJsonValue } from '@/platform/extApi/schema'
import type { NodeId, WidgetChange } from '@/platform/extApi/types'

import { nodeTypeOf } from './commits'
import { invalidArgumentText } from './invalidArgument'
import { reportListenerFailure } from './listeners'
import { reportWarning } from './reportWarning'
import { runningPack } from './runningAs'

const MEMBER = 'nodes.forEach'
const reported = new Set<string>()
const failures = new WeakMap<object, Set<string>>()

function isWidgetChange(entry: unknown): boolean {
  if (typeof entry !== 'object' || !entry) return false
  return (
    'nodeId' in entry &&
    typeof entry.nodeId === 'string' &&
    'widgetId' in entry &&
    typeof entry.widgetId === 'string' &&
    'name' in entry &&
    typeof entry.name === 'string' &&
    'previous' in entry &&
    'value' in entry &&
    (entry.previous === undefined || isSavableJsonValue(entry.previous)) &&
    (entry.value === undefined || isSavableJsonValue(entry.value))
  )
}

function prepare(entries: unknown, nodeTypes: unknown) {
  try {
    if (!Array.isArray(entries)) return
    const items: unknown[] = Array.from(entries)
    if (
      !items.every((entry) => typeof entry === 'string') &&
      !items.every(isWidgetChange)
    )
      return
    const prepared = items.map((entry) => ({ entry, id: nodeIdOfEntry(entry) }))
    if (!isTypeList(nodeTypes)) return { prepared }
    return {
      prepared,
      types: new Set(typeof nodeTypes === 'string' ? [nodeTypes] : nodeTypes)
    }
  } catch {
    return
  }
}

function isTypeList(value: unknown): value is string | readonly string[] {
  return (
    typeof value === 'string' ||
    (Array.isArray(value) &&
      value.every((type): type is string => typeof type === 'string'))
  )
}

function nodeIdOfEntry(entry: unknown): unknown {
  return typeof entry === 'object' && entry !== null && 'nodeId' in entry
    ? entry.nodeId
    : entry
}

function firstReport(of: string): boolean {
  const key = `${runningPack() ?? ''}\u0000${of}`
  if (reported.has(key)) return false
  reported.add(key)
  return true
}

function refuse(needed: string, received: unknown): void {
  const message = invalidArgumentText(MEMBER, needed, received)
  if (firstReport(message)) reportWarning('node_api_invalid_argument', message)
}

/** `comfy.nodes.forEach`: runs `fn` for each entry whose node type is listed, each in its own `try`; for an argument of the wrong kind it reports once per pack and runs nothing. */
export function nodeForEach(
  ids: readonly NodeId[],
  nodeTypes: string | readonly string[],
  fn: (id: NodeId) => void
): void
export function nodeForEach(
  changes: readonly WidgetChange[],
  nodeTypes: string | readonly string[],
  fn: (change: WidgetChange) => void
): void
export function nodeForEach(
  entries: unknown,
  nodeTypes: unknown,
  fn: unknown
): void {
  const parsed = prepare(entries, nodeTypes)
  if (!parsed) {
    return refuse('a list of ids or widget changes', entries)
  }
  if (!parsed.types) {
    return refuse('a node type or a list of them', nodeTypes)
  }
  if (typeof fn !== 'function') return refuse('a function to call', fn)
  const visitor = fn
  const pack = runningPack() ?? ''
  function failed(error: unknown) {
    const known = failures.get(visitor) ?? new Set<string>()
    if (known.has(pack)) return
    known.add(pack)
    failures.set(visitor, known)
    reportListenerFailure(MEMBER, error)
  }
  for (const { entry, id } of parsed.prepared) {
    const type = nodeTypeOf(id)
    if (type === undefined || !parsed.types.has(type)) continue
    try {
      const result: unknown = fn(entry)
      if (result instanceof Promise) void result.catch(failed)
    } catch (error) {
      failed(error)
    }
  }
}
