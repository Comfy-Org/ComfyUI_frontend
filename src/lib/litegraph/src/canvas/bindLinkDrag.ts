import type { CanvasPointer } from '@/lib/litegraph/src/CanvasPointer'
import type { LinkConnector } from './LinkConnector'
import type { RenderLink } from './RenderLink'

const interruptedLinks = new WeakSet<RenderLink>()

export function canStartLinkDrag(connector: LinkConnector): boolean {
  const pending = connector.renderLinks.at(0)
  if (pending && interruptedLinks.has(pending)) connector.reset(true)
  return !connector.isConnecting
}

export function bindLinkDrag(
  pointer: CanvasPointer,
  connector: LinkConnector,
  drop: NonNullable<CanvasPointer['onDragEnd']>,
  cleanup?: () => void,
): void {
  const canvasWindow = pointer.element.ownerDocument.defaultView
  canvasWindow?.addEventListener('blur', cancelDrag)
  pointer.onDragEnd = drop
  pointer.finally = finalize

  function cancelDrag() {
    const interrupted = connector.renderLinks.at(0)
    pointer.reset()
    if (interrupted && connector.renderLinks[0] === interrupted) {
      interruptedLinks.add(interrupted)
    }
  }

  function finalize() {
    canvasWindow?.removeEventListener('blur', cancelDrag)
    cleanup?.()
    connector.reset(true)
  }
}
