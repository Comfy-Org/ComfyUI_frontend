import type { AppMode } from '@comfyorg/graph-model/appMode'
import { getWorkflowMode, isAppModeValue } from '@comfyorg/graph-model/appMode'
import type { LGraph } from '@comfyorg/litegraph/litegraph'
import { reduceAllNodes } from '@comfyorg/litegraph/utils/graphTraversalUtil'
import type {
  ExecutionContext,
  QueuedExecutionSnapshot,
} from '@comfyorg/telemetry/types'

import { TOOLKIT_NODES } from '@/constants/essentialsNodes'
import { normalizeSearchAttribution } from '@/platform/telemetry/utils/searchAttribution'
import type { ComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useWorkflowTemplatesStore } from '@/platform/workflow/templates/repositories/workflowTemplatesStore'
import { isAppTemplate } from '@/platform/workflow/templates/utils/templateDisplay'
import { useApp } from '@/scripts/appInstance'
import { useNodeDefStore } from '@/stores/nodeDefStore'
import { NodeSourceType } from '@/types/nodeSource'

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

type ResolveTemplateIdentityOptions = {
  filenameStem: string | undefined
  workflow: WorkflowAttributionInput | null | undefined
  searchProps: Pick<QueuedExecutionSnapshot, 'search_id' | 'search_session_id'>
  templatesStore: ReturnType<typeof useWorkflowTemplatesStore>
}

type ResolveWorkflowIdentityOptions = {
  workflow: WorkflowAttributionInput | null | undefined
  modeOverride?: AppMode
}

export type GetQueuedExecutionSnapshotOptions = {
  workflow?: WorkflowAttributionInput | null
  modeOverride?: AppMode
}

export type GetExecutionContextOptions = {
  workflow?: ComfyWorkflow | null
  graph?: LGraph | null
}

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
      toolkit_node_names: [],
    },
  )
}

function isWorkflowLinearApp(
  workflow: WorkflowAttributionInput | null | undefined,
): boolean {
  return (
    workflow?.initialMode === 'app' ||
    workflow?.activeState?.extra?.linearMode === true
  )
}

function buildSearchProps(
  workflow: WorkflowAttributionInput | null | undefined,
): Pick<QueuedExecutionSnapshot, 'search_id' | 'search_session_id'> {
  const { searchId, searchSessionId } = normalizeSearchAttribution({
    searchId: workflow?.searchId,
    searchSessionId: workflow?.searchSessionId,
  })
  return {
    ...(searchId && { search_id: searchId }),
    ...(searchSessionId && { search_session_id: searchSessionId }),
  }
}

function extractRawFilename(
  workflow: WorkflowAttributionInput | null | undefined,
): string | undefined {
  if (!workflow) return undefined
  if (workflow.fullFilename) return workflow.fullFilename
  if (workflow.filename) return workflow.filename
  return workflow.path ? workflow.path.split('/').pop() : undefined
}

function resolveTemplateIdentity({
  filenameStem,
  workflow,
  searchProps,
  templatesStore,
}: ResolveTemplateIdentityOptions):
  | { workflowName: string | undefined; isKnownTemplate: boolean }
  | undefined {
  if (filenameStem && templatesStore.isKnownTemplateName(filenameStem)) {
    return { workflowName: filenameStem, isKnownTemplate: true }
  }
  if (workflow?.isPersisted) {
    return undefined
  }
  const stampedTemplateName = workflow?.templateName?.trim() || undefined
  if (stampedTemplateName) {
    return {
      workflowName: stampedTemplateName,
      isKnownTemplate: templatesStore.isKnownTemplateName(stampedTemplateName),
    }
  }
  if (searchProps.search_id) {
    return { workflowName: undefined, isKnownTemplate: false }
  }
  return undefined
}

function resolveWorkflowIdentity({
  workflow,
  modeOverride,
}: ResolveWorkflowIdentityOptions): QueuedExecutionSnapshot & {
  resolvedTemplateName?: string
} {
  const templatesStore = useWorkflowTemplatesStore()
  const resolvedMode =
    modeOverride ??
    getWorkflowMode({
      activeMode: workflow?.activeMode ?? null,
      initialMode: workflow?.initialMode,
    })
  const isAppMode = isAppModeValue(resolvedMode)
  const searchProps = buildSearchProps(workflow)
  const rawFullFilename = extractRawFilename(workflow)
  const filenameStem = rawFullFilename?.replace(/\.json$/i, '')

  const templateIdentity = resolveTemplateIdentity({
    filenameStem,
    workflow,
    searchProps,
    templatesStore,
  })

  if (templateIdentity) {
    const knownTemplateName = templateIdentity.isKnownTemplate
      ? templateIdentity.workflowName
      : undefined
    const template = knownTemplateName
      ? templatesStore.getTemplateByName(knownTemplateName)
      : undefined
    const isApp =
      template?.isApp !== undefined
        ? isAppTemplate(template)
        : isWorkflowLinearApp(workflow)
    return {
      is_template: true,
      workflow_name: templateIdentity.workflowName,
      resolvedTemplateName: knownTemplateName,
      is_app: isApp,
      is_app_mode: isAppMode,
      ...searchProps,
    }
  }

  return {
    is_template: false,
    workflow_name: rawFullFilename
      ? (workflow?.filename ?? filenameStem)
      : undefined,
    is_app: isWorkflowLinearApp(workflow),
    is_app_mode: isAppMode,
    ...searchProps,
  }
}

function buildTemplateMetadata(
  resolvedTemplateName: string,
  templatesStore: ReturnType<typeof useWorkflowTemplatesStore>,
) {
  const template = templatesStore.getTemplateByName(resolvedTemplateName)
  const english = templatesStore.getEnglishMetadata(resolvedTemplateName)
  const pick = <
    K extends 'category' | 'tags' | 'models' | 'useCase' | 'license',
  >(
    key: K,
  ) => english?.[key] ?? template?.[key]
  return {
    template_source: template?.sourceModule,
    template_category: pick('category'),
    template_tags: pick('tags'),
    template_models: pick('models'),
    template_use_case: pick('useCase'),
    template_license: pick('license'),
  }
}

export function getQueuedExecutionSnapshot(
  options?: GetQueuedExecutionSnapshotOptions,
): QueuedExecutionSnapshot {
  const targetWorkflow =
    options?.workflow === undefined
      ? useWorkflowStore().activeWorkflow
      : options.workflow
  const { resolvedTemplateName: _, ...snapshot } = resolveWorkflowIdentity({
    workflow: targetWorkflow,
    modeOverride: options?.modeOverride,
  })
  return snapshot
}

export function getExecutionContext(
  options?: GetExecutionContextOptions,
): ExecutionContext {
  const targetWorkflow =
    options?.workflow === undefined
      ? useWorkflowStore().activeWorkflow
      : options.workflow
  const targetGraph =
    options?.graph ?? targetWorkflow?.graph ?? useApp().rootGraph
  const nodeCounts = collectNodeMetrics(targetGraph)
  const { resolvedTemplateName, ...snapshot } = resolveWorkflowIdentity({
    workflow: targetWorkflow,
  })

  if (snapshot.is_template && resolvedTemplateName) {
    return {
      ...snapshot,
      ...buildTemplateMetadata(
        resolvedTemplateName,
        useWorkflowTemplatesStore(),
      ),
      ...nodeCounts,
    }
  }

  return {
    ...snapshot,
    ...nodeCounts,
  }
}
