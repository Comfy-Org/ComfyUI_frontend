import { shallowReactive } from 'vue'

import type { LGraph } from '@/lib/litegraph/src/litegraph'

const loadingGraphs = new WeakSet<LGraph>()
const graphLoadGenerations = shallowReactive(new WeakMap<LGraph, number>())

export function beginGraphLoad(graph: LGraph): void {
  loadingGraphs.add(graph)
  graphLoadGenerations.set(graph, getGraphLoadGeneration(graph) + 1)
}

export function endGraphLoad(graph: LGraph): void {
  loadingGraphs.delete(graph)
}

export function isGraphLoading(graph: LGraph | null | undefined): boolean {
  return graph != null && loadingGraphs.has(graph)
}

export function getGraphLoadGeneration(graph: LGraph): number {
  return graphLoadGenerations.get(graph) ?? 0
}
