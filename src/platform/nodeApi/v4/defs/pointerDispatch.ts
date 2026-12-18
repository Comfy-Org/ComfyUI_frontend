import type { LGraphNode } from '@/lib/litegraph/src/litegraph'

import { reportIfRejected } from '@/platform/nodeApi/shared/listeners'
import type { DraggedFile } from '@/platform/nodeApi/v4/types'
import { asking } from '@/platform/nodeApi/v4/edit/questionHooks'
import type { Deliver, MethodInstaller } from './dispatchContext'

/** Delivers what the renderers report of the pointer over a node, and asks which dragged files it takes and hands them over. */
export function pointerInstallers(
  deliver: Deliver
): Record<string, MethodInstaller> {
  return {
    onMouseEnter(target, type) {
      const previous = target.onMouseEnter
      target.onMouseEnter = function (event) {
        previous?.call(this, event)
        deliver(type, 'onHover', this, (callback, handle) =>
          callback(handle, true)
        )
      }
    },
    onMouseLeave(target, type) {
      const previous = target.onMouseLeave
      target.onMouseLeave = function (event) {
        previous?.call(this, event)
        deliver(type, 'onHover', this, (callback, handle) =>
          callback(handle, false)
        )
      }
    },
    onDblClick(target, type) {
      const previous = target.onDblClick
      target.onDblClick = function (...args) {
        previous?.call(this, ...args)
        deliver(type, 'onDoubleClick', this, (callback, handle) =>
          callback(handle)
        )
      }
    },
    onDragOver(target, type) {
      const previous = target.onDragOver
      target.onDragOver = function (event) {
        if (previous?.call(this, event)) return true
        const dragged = draggedFiles(event)
        return takesAny(deliver, type, this, dragged)
      }
    },
    onDragDrop(target, type) {
      const previous = target.onDragDrop
      target.onDragDrop = function (event) {
        const files = droppedFiles(event)
        const own: unknown = previous?.call(this, event)
        const hooks = () => {
          const taken = takesAny(deliver, type, this, files.map(described))
          deliver(type, 'onDrop', this, (drop, handle) => {
            for (const file of files) {
              if (drop.takes(handle, described(file)))
                reportIfRejected('onDrop', drop.handle(handle, file))
            }
          })
          return taken
        }
        if (own instanceof Promise) {
          return own.then((claimed: unknown) => claimed === true || hooks())
        }
        return own === true || hooks()
      }
    }
  }
}

function takesAny(
  deliver: Deliver,
  type: string,
  node: LGraphNode,
  files: readonly DraggedFile[]
): boolean {
  return deliver(type, 'canDrop', node, (canDrop, handle) =>
    files.some((file) => {
      const answer: unknown = asking('canDrop', () => canDrop(handle, file))
      return answer === true
    })
  ).includes(true)
}

function draggedFiles(event: DragEvent): readonly DraggedFile[] {
  return Array.from(event.dataTransfer?.items ?? []).flatMap((item) =>
    item.kind === 'file'
      ? [Object.freeze({ name: undefined, type: item.type })]
      : []
  )
}

function droppedFiles(event: DragEvent): readonly File[] {
  return Array.from(event.dataTransfer?.files ?? [])
}

function described(file: File): DraggedFile {
  return Object.freeze({ name: file.name, type: file.type })
}
