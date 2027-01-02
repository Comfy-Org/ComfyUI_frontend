import type { Op } from '@comfyorg/comfy-multi-player'
import { throttle } from 'es-toolkit'
import type { ThrottledFunction } from 'es-toolkit'

import { useToast } from '@/components/ui/toast/toastStore'
import { i18n } from '@/i18n'
import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { createToastId } from '@/types/toastId'

import type { DocOpFailure } from './docFrameClient'
import { createReportBudget } from './opSender'
import type { OpsResultView } from './opSender'
import { refusedWidgetCause } from './refusedWidgetCause'
import type { RefusedWidgetCause } from './refusedWidgetCause'
import { reportLostEdit } from './reportLostEdit'

const NOTICE_LIFE_MS = 10_000
const NOTICE_ID = createToastId()

/** Acknowledged ops the document does not show as written. */
export interface LostEdits {
  overwritten: readonly Op[]
  unconfirmed: readonly Op[]
}

export function rejectedOp(
  ops: readonly Op[],
  failed: DocOpFailure,
): Op | undefined {
  return ops.find((op) => op.op_id === failed.op_id) ?? ops[failed.index]
}

/**
 * Doc-host codes for a refused widget write. Both halves are load-bearing: the
 * applier raises `uncatalogued_widget_write` and `unknown_widget` for
 * `add_node` too, so the op the host NAMED must also be a widget write; and a
 * `set_widget` refused for an unrelated reason (`catalog_required`,
 * `malformed_op`) is not a widget-addressing failure and gets the generic copy.
 */
export const WIDGET_WRITE_REJECTION_CODES: ReadonlySet<string> = new Set([
  'opaque_widgets',
  'uncatalogued_widget_write',
  'unknown_widget',
  'widget_out_of_range',
])

function isRejectedWidgetWrite(
  ops: readonly Op[],
  failed: DocOpFailure | undefined,
): boolean {
  if (failed === undefined) return false
  return (
    WIDGET_WRITE_REJECTION_CODES.has(failed.code) &&
    rejectedOp(ops, failed)?.op === 'set_widget'
  )
}

function nodeFieldTarget(nodeId: string | number, field: string): string {
  const t = i18n.global.t
  const plain = { escapeParameter: false }
  return t(
    'agent.editRejected.targets.nodeField',
    { id: String(nodeId), field },
    plain,
  )
}

function rejectedTarget(op: Op | undefined): string | undefined {
  const t = i18n.global.t
  const plain = { escapeParameter: false }
  switch (op?.op) {
    case 'set_widget':
      return nodeFieldTarget(op.node_id, op.widget)
    case 'add_node':
      return op.class_type
    case 'set_node_field':
      return nodeFieldTarget(op.node_id, op.field)
    case 'delete_node':
      return t(
        'agent.editRejected.targets.node',
        { id: String(op.node_id) },
        plain,
      )
    case 'clear':
      return t('agent.editRejected.targets.clear')
    case 'connect':
    case 'disconnect':
      return t(
        'agent.editRejected.targets.link',
        { id: String(op.link_id) },
        plain,
      )
    default:
      return undefined
  }
}

type FindLiveNode = (
  nodeId: string | number,
  workflowId: string | undefined,
) => LGraphNode | undefined

function widgetCauseOf(
  op: Extract<Op, { op: 'set_widget' }>,
  findLiveNode: FindLiveNode,
  workflowId: string | undefined,
): { node?: LGraphNode; widgetCause?: RefusedWidgetCause } {
  if (op.path != null) return { widgetCause: 'subgraph_widget' }
  try {
    const node = findLiveNode(op.node_id, workflowId)
    return { node, widgetCause: refusedWidgetCause(node, op.widget) }
  } catch {
    return {}
  }
}

function rejectedOpContext(
  op: Op | undefined,
  widgetWrite: { findLiveNode: FindLiveNode; workflowId?: string } | undefined,
): {
  nodeId?: string | number
  classType?: string
  widget?: string
  widgetCause?: RefusedWidgetCause
} {
  switch (op?.op) {
    case 'set_widget': {
      if (!widgetWrite) return { nodeId: op.node_id }
      const { node, widgetCause } = widgetCauseOf(
        op,
        widgetWrite.findLiveNode,
        widgetWrite.workflowId,
      )
      return {
        nodeId: op.node_id,
        widget: op.widget,
        ...(widgetCause ? { widgetCause } : {}),
        ...(node?.type ? { classType: node.type } : {}),
      }
    }
    case 'set_node_field':
    case 'delete_node':
      return { nodeId: op.node_id }
    case 'add_node':
      return { nodeId: op.node_id, classType: op.class_type }
    default:
      return {}
  }
}

function withReason(
  notice: string,
  target: string | undefined,
  code: string,
): string {
  const plain = { escapeParameter: false }
  if (target && code && code !== 'unspecified')
    return i18n.global.t(
      'agent.editRejected.withReason',
      { notice, target, code },
      plain,
    )
  if (target)
    return i18n.global.t(
      'agent.editRejected.withReasonTarget',
      { notice, target },
      plain,
    )
  if (!code || code === 'unspecified') return notice
  return i18n.global.t(
    'agent.editRejected.withReasonCode',
    { notice, code },
    plain,
  )
}

/**
 * Schema §4 aborts the REMAINDER of a batch, so a rejected result can still
 * carry an applied prefix — which is what `partial` distinguishes.
 */
function noticeKey(widgetWrite: boolean, partial: boolean): string {
  if (widgetWrite) {
    return partial
      ? 'agent.editRejected.widgetWritePartial'
      : 'agent.editRejected.widgetWrite'
  }
  return partial
    ? 'agent.editRejected.genericPartial'
    : 'agent.editRejected.generic'
}

export function createRejectedOpNotifier(
  findLiveNode: FindLiveNode = () => undefined,
) {
  const throttledToasts = new Map<
    string,
    ThrottledFunction<(description: string) => void>
  >()
  // The partial-save notice says what did land; a bare refusal notice on the
  // same toast must not replace it while it is still showing.
  let partialWidgetNoticeAt = Number.NEGATIVE_INFINITY

  function showToast(kind: string, description: string): void {
    const toast = throttledToasts.get(kind)
    if (toast) return toast(description)
    const throttled = throttle(
      (detail: string) =>
        useToast().error(i18n.global.t('g.error'), {
          id: NOTICE_ID,
          description: detail,
          duration: NOTICE_LIFE_MS,
        }),
      NOTICE_LIFE_MS,
      { edges: ['leading'] },
    )
    throttledToasts.set(kind, throttled)
    throttled(description)
  }

  function reportRejectedEdit(
    ops: readonly Op[],
    result: OpsResultView,
    failed: DocOpFailure | undefined,
    code: string,
    widgetWrite: boolean,
  ): void {
    const accepted = new Set([...result.applied, ...result.skipped])
    reportLostEdit(
      'host_rejected',
      ops.filter((op) => !accepted.has(op.op_id)),
      {
        code,
        workflowId: result.workflowId,
        message: failed?.message,
        failedIndex: failed?.index,
        errorType: widgetWrite
          ? 'error_applying_agent_widget_edit'
          : 'error_applying_agent_graph_edit',
        ...rejectedOpContext(
          failed && rejectedOp(ops, failed),
          widgetWrite
            ? { findLiveNode, workflowId: result.workflowId }
            : undefined,
        ),
      },
    )
  }

  function notifyRejected(ops: readonly Op[], result: OpsResultView): void {
    const { failed } = result
    const widgetWrite = isRejectedWidgetWrite(ops, failed)
    const code = failed?.code ?? result.code ?? 'unspecified'
    reportRejectedEdit(ops, result, failed, code, widgetWrite)
    const partial = result.applied.length > 0 && failed !== undefined
    const kind = noticeKey(widgetWrite, partial)
    const notice = i18n.global.t(kind)
    const target = failed && rejectedTarget(rejectedOp(ops, failed))
    if (kind === 'agent.editRejected.widgetWritePartial')
      partialWidgetNoticeAt = Date.now()
    showToast(kind, withReason(notice, target, code))
  }

  const mayReportLostEdit = createReportBudget()

  function notifyLostEdits(
    result: OpsResultView,
    { overwritten, unconfirmed }: LostEdits,
  ): void {
    if (overwritten.length > 0)
      reportLostEdit(
        'host_rejected',
        overwritten,
        {
          code: 'lww_dropped',
          workflowId: result.workflowId,
          errorType: 'error_applying_agent_graph_edit',
        },
        { shouldReport: mayReportLostEdit() },
      )
    if (unconfirmed.length > 0)
      reportLostEdit(
        'unconfirmed',
        unconfirmed,
        { code: 'replayed_without_outcome', workflowId: result.workflowId },
        { shouldReport: mayReportLostEdit() },
      )
    if (!result.ok) return
    const kind =
      overwritten.length > 0
        ? 'agent.editRejected.overwritten'
        : 'agent.editRejected.unconfirmed'
    showToast(kind, i18n.global.t(kind))
  }

  return {
    notify(ops: readonly Op[], result: OpsResultView) {
      if (result.ok) return
      notifyRejected(ops, result)
    },
    notifyLostEdits,
    notifyWidgetWriteRefused(nodeId: string | number, widgetName: string) {
      if (Date.now() - partialWidgetNoticeAt < NOTICE_LIFE_MS) return
      const notice = i18n.global.t('agent.editRejected.widgetWrite')
      showToast(
        'agent.editRejected.widgetWrite',
        withReason(notice, nodeFieldTarget(nodeId, widgetName), 'unspecified'),
      )
    },
  }
}
