import { countBy } from 'es-toolkit'

import { useToast } from '@/components/ui/toast/toastStore'
import {
  convertSetGetNodesToNamedLinks,
  countConvertibleSetGetNodes,
  setGetNodesIn,
  setGetSkipReason
} from '@/core/graph/namedOutputs/setGetMigration'
import {
  convertUseEverywhereToNamedLinks,
  countConvertibleUseEverywhereNodes,
  useEverywhereNodesIn,
  useEverywhereSkipReason
} from '@/core/graph/namedOutputs/useEverywhereMigration'
import { t } from '@/i18n'
import type {
  LGraph,
  LGraphCanvas,
  LGraphNode
} from '@/lib/litegraph/src/litegraph'
import { createToastId } from '@/types/toastId'

interface NamedLinkMigration {
  messages: 'setGetConversion' | 'useEverywhereConversion'
  ids: { selected: string; all: string }
  nodesIn: (root: LGraph, scope?: readonly LGraphNode[]) => LGraphNode[]
  skipReason: (node: LGraphNode) => string
  count: (root: LGraph, scope?: readonly LGraphNode[]) => number
  convert: (
    host: LGraphCanvas,
    root: LGraph,
    scope?: readonly LGraphNode[]
  ) => boolean
}

const setGet: NamedLinkMigration = {
  messages: 'setGetConversion',
  ids: { selected: 'convertSetGetNodes', all: 'convertAllSetGetNodes' },
  nodesIn: setGetNodesIn,
  skipReason: setGetSkipReason,
  count: countConvertibleSetGetNodes,
  convert: convertSetGetNodesToNamedLinks
}

const useEverywhere: NamedLinkMigration = {
  messages: 'useEverywhereConversion',
  ids: {
    selected: 'convertUseEverywhereNodes',
    all: 'convertAllUseEverywhereNodes'
  },
  nodesIn: useEverywhereNodesIn,
  skipReason: useEverywhereSkipReason,
  count: countConvertibleUseEverywhereNodes,
  convert: convertUseEverywhereToNamedLinks
}

const conversionToast = createToastId()

function unchangedSummary(
  { messages }: NamedLinkMigration,
  unchanged: string[]
): string | undefined {
  if (!unchanged.length) return undefined
  const reasons = Object.entries(countBy(unchanged, (reason) => reason))
    .map(
      ([reason, count]) => `${t(`${messages}.reasons.${reason}`)} (${count})`
    )
    .join(', ')
  return t(
    `${messages}.leftUnchanged`,
    { count: unchanged.length, reasons },
    unchanged.length
  )
}

function reportConversion(
  migration: NamedLinkMigration,
  converted: number,
  unchanged: string[]
) {
  const toast = useToast()
  const description = unchangedSummary(migration, unchanged)
  const options = {
    id: conversionToast,
    description,
    duration: description ? 5000 : 3000
  }
  if (converted)
    toast.success(
      t(`${migration.messages}.converted`, { count: converted }, converted),
      options
    )
  else if (description) toast.warning(t(`${migration.messages}.title`), options)
  else toast.dismiss(conversionToast)
}

function convertNodes(
  migration: NamedLinkMigration,
  canvas: LGraphCanvas,
  root: LGraph,
  scope?: readonly LGraphNode[]
): void {
  const before = migration.nodesIn(root, scope).length
  migration.convert(canvas, root, scope)
  const remaining = migration.nodesIn(root, scope)
  reportConversion(
    migration,
    before - remaining.length,
    remaining.map(migration.skipReason)
  )
}

/** Converts the workflow's Set/Get nodes, or only the scope nodes' names, in one undo step and reports what changed. */
export function convertSetGetNodes(
  canvas: LGraphCanvas,
  root: LGraph,
  scope?: readonly LGraphNode[]
): void {
  convertNodes(setGet, canvas, root, scope)
}

/** Converts the workflow's Use Everywhere broadcasts, or only the scope nodes', in one undo step and reports what changed. */
export function convertUseEverywhereNodes(
  canvas: LGraphCanvas,
  root: LGraph,
  scope?: readonly LGraphNode[]
): void {
  convertNodes(useEverywhere, canvas, root, scope)
}

function repairItem(
  migration: NamedLinkMigration,
  canvas: LGraphCanvas,
  graph: LGraph,
  scope?: readonly LGraphNode[]
) {
  const root = graph.rootGraph
  const count = migration.count(root, scope)
  if (!count) return undefined
  return {
    id: scope ? migration.ids.selected : migration.ids.all,
    label: scope
      ? t(`${migration.messages}.convertSelected`, { count }, count)
      : t(`${migration.messages}.convertAll`),
    action: () => {
      if (
        canvas.graph?.rootGraph !== root ||
        canvas.state.readOnly ||
        canvas.selectOnly
      )
        return
      convertNodes(migration, canvas, root, scope)
    }
  }
}

export function nodeNamedLinkRepairs(
  canvas: LGraphCanvas,
  graph: LGraph,
  nodes: readonly LGraphNode[]
) {
  return [setGet, useEverywhere].map((migration) =>
    repairItem(migration, canvas, graph, nodes)
  )
}

export function canvasNamedLinkRepairs(canvas: LGraphCanvas, graph: LGraph) {
  return [setGet, useEverywhere].map((migration) =>
    repairItem(migration, canvas, graph)
  )
}
