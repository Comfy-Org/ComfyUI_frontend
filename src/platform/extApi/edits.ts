import type {
  EditBuilder,
  GraphEditResult,
  GraphOp,
  GroupDraft,
  NodeDraft,
  PendingNodeId
} from './types'

type NodeFields = Omit<
  Extract<GraphOp, { op: 'setNodeFields' }>,
  'op' | 'nodeId'
>

export function createEdit(
  build: (tx: EditBuilder) => void,
  reportFailure: (cause: unknown) => void
): GraphEditResult {
  const ops: GraphOp[] = []
  let sealed = false
  let failure: Extract<GraphEditResult, { ok: false }> | undefined

  function refuse(message: string, cause: unknown = new Error(message)) {
    if (failure) return failure
    failure = {
      ok: false,
      failedIndex: ops.length,
      reason: 'invalid_edit',
      message,
      stage: 'check',
      createdNodes: {}
    }
    reportFailure(cause)
    return failure
  }

  function append(op: GraphOp): void {
    if (sealed) {
      refuse('The edit callback has finished')
      return
    }
    if (failure) return
    const previous = ops.at(-1)
    if (
      previous?.op === 'setNodeFields' &&
      op.op === 'setNodeFields' &&
      previous.nodeId === op.nodeId
    ) {
      ops[ops.length - 1] = { ...previous, ...op }
    } else {
      try {
        ops.push(structuredClone(op))
      } catch (cause) {
        refuse('The edit contains a value that cannot be cloned', cause)
      }
    }
  }

  const tx: EditBuilder = {
    addNode(type, options) {
      const tempId: PendingNodeId = `pending:${crypto.randomUUID()}`
      append({ op: 'addNode', type, ...options, tempId })
      return tx.node(tempId)
    },
    node(nodeId) {
      const fields = (value: NodeFields): NodeDraft => {
        append({ op: 'setNodeFields', nodeId, ...value })
        return draft
      }
      const draft: NodeDraft = {
        id: nodeId,
        title: (title) => fields({ title }),
        mode: (mode) => fields({ mode }),
        collapsed: (collapsed) => fields({ collapsed }),
        pinned: (pinned) => fields({ pinned }),
        color: (color) => fields({ color }),
        bgColor: (bgColor) => fields({ bgColor }),
        move(position) {
          append({ op: 'moveNodes', moves: [{ nodeId, position }] })
          return draft
        },
        resize(size) {
          append({ op: 'resizeNodes', resizes: [{ nodeId, size }] })
          return draft
        },
        widgets(values) {
          append({ op: 'setWidgetValues', nodeId, values })
          return draft
        },
        addInput(slot) {
          append({ op: 'addInput', nodeId, name: slot.name, type: slot.type })
          return draft
        },
        removeInput(slot) {
          append({
            op: 'removeInput',
            nodeId,
            slot: typeof slot === 'string' ? { slot } : slot
          })
          return draft
        },
        addOutput(slot) {
          append({ op: 'addOutput', nodeId, name: slot.name, type: slot.type })
          return draft
        },
        removeOutput(slot) {
          append({
            op: 'removeOutput',
            nodeId,
            slot: typeof slot === 'string' ? { slot } : slot
          })
          return draft
        },
        set(ref, value) {
          if (ref.target !== 'node') {
            refuse('Node edits require a node component')
            return draft
          }
          append({
            op: 'setComponent',
            componentKey: ref.key,
            targetId: nodeId,
            value
          })
          return draft
        },
        deleteLegacyProperty(key) {
          if (!key.trim()) {
            refuse('Legacy property key is required')
            return draft
          }
          append({ op: 'deleteLegacyProperty', nodeId, key })
          return draft
        },
        remove: () => append({ op: 'removeNode', nodeId })
      }
      return draft
    },
    addGroup(group) {
      append({ op: 'addGroup', ...group })
      return tx
    },
    group(groupId) {
      const draft: GroupDraft = {
        id: groupId,
        bounds(bounds, patch) {
          append({ op: 'setGroupBounds', groupId, bounds, ...patch })
          return draft
        },
        remove: () => append({ op: 'removeGroup', groupId })
      }
      return draft
    },
    connect(source, target) {
      append({ op: 'connect', source, target })
      return tx
    },
    disconnect(target) {
      append({ op: 'disconnect', ...target })
      return tx
    }
  }

  try {
    const result: unknown = build(tx)
    if (result instanceof Promise) {
      void result.catch(() => {})
      return refuse('Edit callbacks must be synchronous')
    }
    return failure ?? { ok: true, ops }
  } catch (cause) {
    return refuse('The edit callback failed', cause)
  } finally {
    sealed = true
  }
}
