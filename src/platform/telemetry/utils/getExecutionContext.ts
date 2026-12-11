import type { AppMode } from '@comfyorg/graph-model/appMode'
import { getWorkflowMode, isAppModeValue } from '@comfyorg/graph-model/appMode'
import type {
  ExecutionContext,
  QueuedExecutionSnapshot
} from '@comfyorg/telemetry/types'

import { TOOLKIT_NODES } from '@/constants/essentialsNodes'
import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { normalizeSearchAttribution } from '@/platform/telemetry/utils/searchAttribution'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { isAppTemplate } from '@/platform/workflow/templates/utils/templateDisplay'
import { useApp } from '@/scripts/appInstance'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { NodeSourceType } from '@/types/nodeSource'
import { reduceAllNodes } from '@/utils/graphTraversalUtil'

type NodeMetrics = {
  custom_node_count: number
  api_node_count: number
  toolkit_node_count: number
  subgraph_count: number
  total_node_count: number
  has_api_nodes: boolean
  api_node_names: string[]
  has_toolkit_nodes: boolean
  toolkit_node_names: string[]
}

export type WorkflowAttributionInput = Partial<
  Pick<
    ComfyWorkflow,
    | 'filename'
    | 'fullFilename'
    | 'path'
    | 'isPersisted'
    | 'initialMode'
    | 'activeMode'
    | 'activeState'
    | 'searchId'
    | 'searchSessionId'
    | 'templateName'
  >
>

function collectNodeMetrics(graph: LGraph): NodeMetrics {
  const nodeDefStore = useNodeDefStore()
  return reduceAllNodes<NodeMetrics>(
    graph,
    (metrics, node) => {
      const nodeDef = nodeDefStore.fromLGraphNode(node)
      const isCustomNode =
        nodeDef?.nodeSource.type === NodeSourceType.CustomNodes
      const isApiNode = nodeDef?.api_node
      const isSubgraph =
        typeof node.isSubgraphNode === 'function' && node.isSubgraphNode()

      if (isApiNode) {
        metrics.has_api_nodes = true
        const canonicalName = nodeDef.name
        if (canonicalName && !metrics.api_node_names.includes(canonicalName)) {
          metrics.api_node_names.push(canonicalName)
        }
      }

      const isToolkitNode = TOOLKIT_NODES.has(node.type)
      if (isToolkitNode) {
        metrics.has_toolkit_nodes = true
        const trackingName = nodeDef?.name ?? node.type
        if (!metrics.toolkit_node_names.includes(trackingName)) {
          metrics.toolkit_node_names.push(trackingName)
        }
      }

      metrics.custom_node_count += isCustomNode ? 1 : 0
      metrics.api_node_count += isApiNode ? 1 : 0
      metrics.toolkit_node_count += isToolkitNode ? 1 : 0
      metrics.subgraph_count += isSubgraph ? 1 : 0
      metrics.total_node_count += 1

      return metrics
    },
    {
      custom_node_count: 0,
      api_node_count: 0,
      toolkit_node_count: 0,
      subgraph_count: 0,
      total_node_count: 0,
      has_api_nodes: false,
      api_node_names: [],
      has_toolkit_nodes: false,
      toolkit_node_names: []
    }
  )
}

function isWorkflowLinearApp(
  workflow: WorkflowAttributionInput | null | undefined
): boolean {
  return (
    workflow?.initialMode === 'app' ||
    workflow?.activeState?.extra?.linearMode === true
  )
}

function resolveWorkflowIdentity(
  workflow: WorkflowAttributionInput | null | undefined,
  modeOverride?: AppMode
): QueuedExecutionSnapshot & {
  resolvedTemplateName?: string
} {
  const templatesStore = useWorkflowTemplatesStore()
  const resolvedMode =
    modeOverride ??
    getWorkflowMode(workflow as ComfyWorkflow | null | undefined)
  const isAppMode = isAppModeValue(resolvedMode)
  const { searchId, searchSessionId } = normalizeSearchAttribution({
    searchId: workflow?.searchId,
    searchSessionId: workflow?.searchSessionId
  })
  const searchProps = {
    ...(searchId && { search_id: searchId }),
    ...(searchId && searchSessionId && { search_session_id: searchSessionId })
  }

  const rawFullFilename =
    workflow?.fullFilename ??
    workflow?.filename ??
    (workflow?.path ? workflow.path.split('/').pop() : undefined)

  if (rawFullFilename) {
    // Use fullFilename minus .json to reconstruct the template name, which
    // preserves compound suffixes like ".app" (e.g. "foo.app.json" -> "foo.app").
    // Using just `filename` strips ".app.json" entirely (e.g. "foo"), which
    // won't match knownTemplateNames entries like "foo.app".
    const filenameStem = rawFullFilename.replace(/\.json$/i, '')
    const candidateTemplateName = templatesStore.isKnownTemplateName(
      filenameStem
    )
      ? filenameStem
      : !workflow?.isPersisted &&
          workflow?.templateName &&
          templatesStore.isKnownTemplateName(workflow.templateName)
        ? workflow.templateName
        : filenameStem
    const isTemplate = templatesStore.isKnownTemplateName(candidateTemplateName)

    if (isTemplate) {
      const template = templatesStore.getTemplateByName(candidateTemplateName)
      const isApp =
        template?.isApp !== undefined
          ? isAppTemplate(template)
          : isWorkflowLinearApp(workflow)
      return {
        is_template: true,
        workflow_name: candidateTemplateName,
        resolvedTemplateName: candidateTemplateName,
        is_app: isApp,
        is_app_mode: isAppMode,
        ...searchProps
      }
    }

    return {
      is_template: false,
      workflow_name: workflow?.filename ?? filenameStem,
      is_app: isWorkflowLinearApp(workflow),
      is_app_mode: isAppMode,
      ...searchProps
    }
  }

  return {
    is_template: false,
    workflow_name: undefined,
    is_app: isWorkflowLinearApp(workflow),
    is_app_mode: isAppMode,
    ...searchProps
  }
}

/**
 * Snapshots workflow & search attribution onto a queued job so canvas tab
 * switches or subsequent non-search loads do not misattribute `execution_success`
 * or `execution_error` events.
 */
export function getQueuedExecutionSnapshot(
  workflow?: WorkflowAttributionInput | null,
  modeOverride?: AppMode
): QueuedExecutionSnapshot {
  const targetWorkflow =
    workflow === undefined ? useWorkflowStore().activeWorkflow : workflow
  const { resolvedTemplateName: _, ...snapshot } = resolveWorkflowIdentity(
    targetWorkflow,
    modeOverride
  )
  return snapshot
}

export function getExecutionContext(
  workflow?: ComfyWorkflow | null,
  graph?: LGraph | null
): ExecutionContext {
  const workflowStore = useWorkflowStore()
  const templatesStore = useWorkflowTemplatesStore()
  const targetWorkflow =
    workflow === undefined ? workflowStore.activeWorkflow : workflow
  const targetGraph = graph ?? targetWorkflow?.graph ?? useApp().rootGraph
  const nodeCounts = collectNodeMetrics(targetGraph)
  const { resolvedTemplateName, ...snapshot } =
    resolveWorkflowIdentity(targetWorkflow)

  if (snapshot.is_template && resolvedTemplateName) {
    const template = templatesStore.getTemplateByName(resolvedTemplateName)
    const englishMetadata =
      templatesStore.getEnglishMetadata(resolvedTemplateName)

    return {
      ...snapshot,
      template_source: template?.sourceModule,
      template_category: englishMetadata?.category ?? template?.category,
      template_tags: englishMetadata?.tags ?? template?.tags,
      template_models: englishMetadata?.models ?? template?.models,
      template_use_case: englishMetadata?.useCase ?? template?.useCase,
      template_license: englishMetadata?.license ?? template?.license,
      ...nodeCounts
    }
  }

  return {
    ...snapshot,
    ...nodeCounts
  }
}
