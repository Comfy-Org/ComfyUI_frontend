import type { INodeInputSlot } from '@comfyorg/graph-model/slots'
import { z } from 'zod'

import { normalizeLegacyProxyWidgetEntry } from '@/core/graph/subgraph/migration/proxyWidgetMigration'
import { resolveSubgraphInputTarget } from '@/core/graph/subgraph/resolveSubgraphInputTarget'
import { serializedProxyWidgetTupleSchema } from '@/core/schemas/promotionSchema'
import type { SubgraphNode } from '@/lib/litegraph/src/subgraph/SubgraphNode'

type ProxyPairingRefusal =
  | 'no_proxy_widgets'
  | 'values_exceed_proxy_widgets'
  | 'proxy_positions_differ'

export type ProxyHostPairing =
  | { entries: [string, unknown][] }
  | { refusal: ProxyPairingRefusal }

const proxyWidgetsSchema = z.array(serializedProxyWidgetTupleSchema)

function readProxyWidgets(property: unknown) {
  let parsed: unknown = property
  if (typeof property === 'string') {
    try {
      parsed = JSON.parse(property)
    } catch {
      return null
    }
  }
  const result = proxyWidgetsSchema.safeParse(parsed)
  return result.success && result.data.length > 0 ? result.data : null
}

/** Pairs a legacy host value array with live promoted inputs by proxyWidgets position. */
export function pairHostValuesByProxyWidgets(
  host: SubgraphNode,
  liveInputs: readonly INodeInputSlot[],
  declared: readonly string[] | null,
  proxyWidgetsProperty: unknown,
  values: readonly unknown[],
): ProxyHostPairing {
  const tuples = readProxyWidgets(proxyWidgetsProperty)
  if (!tuples) return { refusal: 'no_proxy_widgets' }
  if (values.length > tuples.length)
    return { refusal: 'values_exceed_proxy_widgets' }
  if (
    !declared ||
    liveInputs.length === 0 ||
    new Set(liveInputs.map((input) => input.name)).size !== liveInputs.length
  )
    return { refusal: 'proxy_positions_differ' }
  const keys = tuples.map(([nodeId, widgetName, disambiguator]) => {
    if (nodeId === '-1') {
      const target = resolveSubgraphInputTarget(host, widgetName)
      if (!target || disambiguator != null) return null
      return `${String(target.nodeId)}\u0000${target.widgetName}`
    }
    const entry = normalizeLegacyProxyWidgetEntry(
      host,
      nodeId,
      widgetName,
      disambiguator,
    )
    if (disambiguator != null || entry.disambiguatingSourceNodeId != null)
      return null
    return `${String(entry.sourceNodeId)}\u0000${entry.sourceWidgetName}`
  })
  const used = new Set<number>()
  const entries: [string, unknown][] = []
  for (const input of liveInputs) {
    const target = resolveSubgraphInputTarget(host, input.name)
    if (!target) return { refusal: 'proxy_positions_differ' }
    const key = `${String(target.nodeId)}\u0000${target.widgetName}`
    const index = keys.indexOf(key)
    if (
      index !== declared.indexOf(input.name) ||
      index < 0 ||
      keys.lastIndexOf(key) !== index ||
      used.has(index)
    )
      return { refusal: 'proxy_positions_differ' }
    used.add(index)
    if (index < values.length && Object.hasOwn(values, index))
      entries.push([input.name, values[index]])
  }
  return { entries }
}
