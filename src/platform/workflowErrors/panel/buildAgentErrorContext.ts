import type { SerializedNodeId } from '@comfyorg/graph-model/nodeId'

import type {
  AgentErrorCategory,
  AgentErrorContext,
  AgentErrorContextScope,
  AgentErrorContextSeverity,
  AgentErrorProblem,
} from '@/platform/workflowErrors/agentErrorContext'
import type { MissingMediaGroup } from '@/platform/workflowErrors/missingMedia/types'
import type { MissingModelGroup } from '@/platform/workflowErrors/missingModel/types'

import type { ErrorGroup, ErrorItem } from './types'
import type { MissingPackGroup, SwapNodeGroup } from './useErrorGroups'

export interface MissingGroupContext {
  missingPackGroups: MissingPackGroup[]
  swapNodeGroups: SwapNodeGroup[]
  missingModelGroups: MissingModelGroup[]
  missingMediaGroups: MissingMediaGroup[]
}

interface BuildOptions {
  workflowName?: string
}

function problemMessage(error: ErrorItem): string {
  const base = error.message || error.displayMessage || error.displayTitle || ''
  if (error.displayItemLabel && !base.includes(error.displayItemLabel))
    return `${base} [input: ${error.displayItemLabel}]`.trim()
  return base.trim()
}

function executionCategory(
  group: ErrorGroup,
  error: ErrorItem,
): AgentErrorCategory {
  if (group.severity === 'warning') return 'execution_warning'
  return error.isRuntimeError ? 'execution_failure' : 'validation'
}

function executionProblems(
  group: Extract<ErrorGroup, { type: 'execution' }>,
): AgentErrorProblem[] {
  return group.cards.flatMap((card) => {
    const nodeId = card.nodeId ?? card.graphNodeId ?? card.rawNodeId
    return card.errors.map((error) => ({
      category: executionCategory(group, error),
      catalogId: error.catalogId,
      jobId: error.jobId,
      message: problemMessage(error),
      details: error.details ?? error.displayDetails,
      nodeId,
      nodeType: nodeId == null ? undefined : card.title,
      nodeTitle: card.nodeTitle,
    }))
  })
}

interface NodeUse {
  nodeId: SerializedNodeId
  widgetName: string
}

function usedBy(references: NodeUse[]): string {
  if (references.length === 1) return ` (widget ${references[0].widgetName})`
  const uses = references.map(
    (reference) => `node #${reference.nodeId} widget ${reference.widgetName}`,
  )
  return ` (used by ${uses.join(', ')})`
}

function resourceProblem(
  category: 'missing_model' | 'missing_media',
  message: string,
  references: NodeUse[],
  nodeType: string | undefined,
): AgentErrorProblem {
  if (references.length === 0) return { category, message, nodeType }
  const problem: AgentErrorProblem = {
    category,
    message: `${message}${usedBy(references)}`,
  }
  if (references.length !== 1) return problem
  return { ...problem, nodeId: String(references[0].nodeId), nodeType }
}

function missingModelProblem(
  model: MissingModelGroup['models'][number],
  directory: string | null,
): AgentErrorProblem {
  const suffix = directory ? ` in ${directory}` : ''
  const [only] = model.referencingNodes
  const nodeType =
    model.referencingNodes.length === 1 &&
    String(only.nodeId) === String(model.representative.nodeId)
      ? model.representative.nodeType
      : undefined
  return resourceProblem(
    'missing_model',
    `Missing model "${model.name}"${suffix}`,
    model.referencingNodes,
    nodeType,
  )
}

function missingModelProblems(
  groups: MissingModelGroup[],
): AgentErrorProblem[] {
  return groups.flatMap((group) =>
    group.models.map((model) => missingModelProblem(model, group.directory)),
  )
}

function missingMediaProblems(
  groups: MissingMediaGroup[],
): AgentErrorProblem[] {
  return groups.flatMap((group) =>
    group.items.map((item) =>
      resourceProblem(
        'missing_media',
        `Missing ${group.mediaType} input "${item.name}"`,
        item.referencingNodes,
        item.referencingNodes[0]?.nodeType ?? item.representative.nodeType,
      ),
    ),
  )
}

function missingNodeTypeProblems(
  groups: MissingPackGroup[] | SwapNodeGroup[],
  suffix: string,
): AgentErrorProblem[] {
  return groups.flatMap((group) =>
    group.nodeTypes.map((nodeType) => {
      const type = typeof nodeType === 'string' ? nodeType : nodeType.type
      const nodeId =
        typeof nodeType === 'string' || nodeType.nodeId == null
          ? undefined
          : String(nodeType.nodeId)
      return {
        category: 'missing_node' as const,
        message: `Missing node type "${type}"${suffix}`,
        nodeId,
        nodeType: type,
      }
    }),
  )
}

function withGroupCatalogId(
  problems: AgentErrorProblem[],
  catalogId: string | undefined,
): AgentErrorProblem[] {
  if (!catalogId) return problems
  return problems.map((problem) => ({ catalogId, ...problem }))
}

function problemsForGroup(
  group: ErrorGroup,
  context: MissingGroupContext,
): AgentErrorProblem[] {
  if (group.type === 'execution') return executionProblems(group)
  return withGroupCatalogId(
    missingProblemsForGroup(group, context),
    group.catalogId,
  )
}

function missingProblemsForGroup(
  group: Exclude<ErrorGroup, { type: 'execution' }>,
  context: MissingGroupContext,
): AgentErrorProblem[] {
  switch (group.type) {
    case 'missing_model':
      return missingModelProblems(context.missingModelGroups)
    case 'missing_media':
      return missingMediaProblems(context.missingMediaGroups)
    case 'missing_node':
      return missingNodeTypeProblems(
        context.missingPackGroups,
        ' is not installed',
      )
    case 'swap_nodes':
      return missingNodeTypeProblems(
        context.swapNodeGroups,
        ' (a replacement is available)',
      )
  }
}

function severityFor(group: ErrorGroup): AgentErrorContextSeverity {
  return group.severity === 'error' ? 'error' : 'warning'
}

export function buildGroupErrorContext(
  group: ErrorGroup,
  context: MissingGroupContext,
  options: BuildOptions = {},
): AgentErrorContext {
  const problems = problemsForGroup(group, context)
  return {
    scope: 'card',
    count: problems.length,
    problems,
    label: group.displayTitle,
    severity: severityFor(group),
    workflowName: options.workflowName,
  }
}

interface BuildAllOptions extends BuildOptions {
  label: string
  scope?: AgentErrorContextScope
}

export function buildAllErrorContext(
  groups: ErrorGroup[],
  context: MissingGroupContext,
  options: BuildAllOptions,
): AgentErrorContext {
  const problems = groups.flatMap((group) => problemsForGroup(group, context))
  const severity: AgentErrorContextSeverity = groups.some(
    (group) => group.severity === 'error',
  )
    ? 'error'
    : 'warning'
  return {
    scope: options.scope ?? 'all',
    count: problems.length,
    problems,
    label: options.label,
    severity,
    workflowName: options.workflowName,
  }
}

/**
 * Context for one missing pack, for the row that offers it when no install,
 * search or manager action can be.
 */
export function buildMissingPackErrorContext(
  pack: MissingPackGroup,
  label: string,
  options: BuildOptions = {},
): AgentErrorContext {
  const problems = missingNodeTypeProblems([pack], ' is not installed')
  return {
    scope: 'card',
    count: problems.length,
    problems,
    label,
    severity: 'warning',
    workflowName: options.workflowName,
    packId: pack.packId,
    reason: pack.packId === null ? 'not_in_registry' : 'manager_unavailable',
  }
}

export function buildMissingModelErrorContext(
  model: MissingModelGroup['models'][number],
  directory: string | null,
  options: BuildOptions = {},
): AgentErrorContext {
  return {
    scope: 'card',
    count: 1,
    problems: [missingModelProblem(model, directory)],
    label: model.name,
    severity: 'warning',
    workflowName: options.workflowName,
  }
}
