import { toRootGraphId } from '@comfyorg/graph-model/graphScopeId'
import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { isIssuesTabEnabled } from '@/platform/settings/missingWarningVisibility'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import { useExecutionErrorStore } from '@/stores/executionErrorStore'
import { useErrorGroups } from '@/platform/workflowErrors/panel/useErrorGroups'
import type {
  MissingPackGroup,
  SwapNodeGroup
} from '@/platform/workflowErrors/panel/useErrorGroups'
import {
  buildAllErrorContext,
  buildGroupErrorContext
} from '@/platform/workflowErrors/panel/buildAgentErrorContext'
import type { ErrorGroup } from '@/platform/workflowErrors/panel/types'
import type { MissingMediaGroup } from '@/platform/workflowErrors/missingMedia/types'
import type { MissingModelGroup } from '@/platform/workflowErrors/missingModel/types'

type OverlayCopy = {
  title?: string
  message: string
  aggregate?: true
  unclamped?: true
}

function resolveSingleOverlayCopy(group: ErrorGroup): OverlayCopy | undefined {
  if (group.type === 'execution') {
    const [card] = group.cards
    const [error] = card.errors
    const message = error.toastMessage ?? error.displayMessage ?? error.message

    if (!message) return undefined

    return {
      title: error.toastTitle ?? error.displayTitle ?? group.displayTitle,
      message,
      unclamped: error.toastUnclamped
    }
  }

  const message =
    group.toastMessage ?? group.displayMessage ?? group.displayTitle
  if (!message) return undefined

  return {
    title: group.toastTitle ?? group.displayTitle,
    message
  }
}

function resolveGroupOverlayCopy(group: ErrorGroup): OverlayCopy | undefined {
  const message =
    group.displayMessage ?? group.toastMessage ?? group.displayTitle
  if (!message) return undefined

  return {
    title: group.displayTitle,
    message
  }
}

function countMissingNodeReferences(groups: MissingPackGroup[]): number {
  return groups.reduce((count, group) => count + group.nodeTypes.length, 0)
}

function countSwapNodeReferences(groups: SwapNodeGroup[]): number {
  return groups.reduce((count, group) => count + group.nodeTypes.length, 0)
}

function getMissingModelRows(groups: MissingModelGroup[]) {
  return groups.flatMap((group) => group.models)
}

function getMissingMediaRows(groups: MissingMediaGroup[]) {
  return groups.flatMap((group) => group.items)
}

function hasSingleRowWithAtMostOneReference(
  rows: Array<{ referencingNodes: readonly unknown[] }>
): boolean {
  const row = rows[0]
  return rows.length === 1 && row.referencingNodes.length <= 1
}

interface OverlayGroupContext {
  missingPackGroups: MissingPackGroup[]
  missingModelGroups: MissingModelGroup[]
  missingMediaGroups: MissingMediaGroup[]
  swapNodeGroups: SwapNodeGroup[]
}

function isSingleLeafGroup(
  group: ErrorGroup,
  context: OverlayGroupContext
): boolean {
  if (group.type === 'execution') {
    return group.cards.length === 1 && group.cards[0]?.errors.length === 1
  }

  if (group.type === 'missing_node') {
    return (
      context.missingPackGroups.length === 1 &&
      countMissingNodeReferences(context.missingPackGroups) === 1
    )
  }

  if (group.type === 'swap_nodes') {
    return (
      context.swapNodeGroups.length === 1 &&
      countSwapNodeReferences(context.swapNodeGroups) === 1
    )
  }

  if (group.type === 'missing_model') {
    return hasSingleRowWithAtMostOneReference(
      getMissingModelRows(context.missingModelGroups)
    )
  }

  return hasSingleRowWithAtMostOneReference(
    getMissingMediaRows(context.missingMediaGroups)
  )
}

function shouldUseAggregateCopyForSingleGroup(
  group: ErrorGroup,
  context: OverlayGroupContext
): boolean {
  if (group.type === 'missing_node') {
    return context.missingPackGroups.length > 1
  }

  if (group.type === 'swap_nodes') {
    return context.swapNodeGroups.length > 1
  }

  if (group.type === 'missing_model') {
    return getMissingModelRows(context.missingModelGroups).length > 1
  }

  if (group.type === 'missing_media') {
    return getMissingMediaRows(context.missingMediaGroups).length > 1
  }

  return false
}

export function useErrorOverlayState() {
  const { t } = useI18n()
  const executionErrorStore = useExecutionErrorStore()
  const workflowStore = useWorkflowStore()
  const {
    allErrorGroups,
    missingPackGroups,
    missingModelGroups,
    missingMediaGroups,
    swapNodeGroups
  } = useErrorGroups('')

  const hasError = computed(() =>
    allErrorGroups.value.some((group) => group.severity === 'error')
  )

  const downloadableMissingModelGroups = computed(() =>
    allErrorGroups.value.every((group) => group.type === 'missing_model')
      ? missingModelGroups.value
      : []
  )

  const totalErrorCount = computed(() =>
    allErrorGroups.value.reduce((sum, group) => sum + group.count, 0)
  )

  const multipleIssueCountLabel = computed(() =>
    t(
      'errorOverlay.multipleIssueCount',
      { count: totalErrorCount.value },
      totalErrorCount.value
    )
  )

  const aggregateOverlayCopy = computed<OverlayCopy>(() => ({
    title: multipleIssueCountLabel.value,
    message: t('errorOverlay.multipleIssuesMessage'),
    aggregate: true
  }))

  const overlayCopy = computed<OverlayCopy | undefined>(() => {
    const groups = allErrorGroups.value
    if (groups.length === 0) return undefined
    if (groups.length > 1) return aggregateOverlayCopy.value

    const [group] = groups
    const context = {
      missingPackGroups: missingPackGroups.value,
      missingModelGroups: missingModelGroups.value,
      missingMediaGroups: missingMediaGroups.value,
      swapNodeGroups: swapNodeGroups.value
    }

    if (shouldUseAggregateCopyForSingleGroup(group, context)) {
      return aggregateOverlayCopy.value
    }

    if (isSingleLeafGroup(group, context)) {
      return resolveSingleOverlayCopy(group) ?? resolveGroupOverlayCopy(group)
    }

    return resolveGroupOverlayCopy(group)
  })

  const overlayMessage = computed(() => overlayCopy.value?.message ?? '')

  const overlayTitle = computed(() => overlayCopy.value?.title ?? '')

  const overlayUnclamped = computed(() => overlayCopy.value?.unclamped === true)

  const overlayGroupKeys = computed(() =>
    allErrorGroups.value.map((group) => group.groupKey)
  )

  const askAgentContext = computed(() => {
    const groups = allErrorGroups.value
    if (groups.length === 0) return undefined
    const context = {
      missingPackGroups: missingPackGroups.value,
      swapNodeGroups: swapNodeGroups.value,
      missingModelGroups: missingModelGroups.value,
      missingMediaGroups: missingMediaGroups.value
    }
    const base =
      groups.length === 1
        ? buildGroupErrorContext(groups[0], context)
        : buildAllErrorContext(groups, context, {
            label: t('agent.errorContext.allLabel')
          })
    return overlayTitle.value && !overlayCopy.value?.aggregate
      ? { ...base, label: overlayTitle.value }
      : base
  })

  const isVisible = computed(() => {
    const viewedRootGraph = workflowStore.activeWorkflow?.graph
    return (
      !!viewedRootGraph &&
      executionErrorStore.isErrorOverlayOpenFor(
        toRootGraphId(viewedRootGraph.id)
      ) &&
      isIssuesTabEnabled() &&
      totalErrorCount.value > 0 &&
      overlayMessage.value.trim().length > 0
    )
  })

  return {
    hasError,
    downloadableMissingModelGroups,
    isVisible,
    overlayMessage,
    overlayTitle,
    overlayUnclamped,
    overlayGroupKeys,
    totalErrorCount,
    askAgentContext
  }
}
