import type { CanvasPointerEvent } from '@comfyorg/graph-model/events'
import type { CanvasPointer } from '@/lib/litegraph/src/CanvasPointer'
import type { LinkConnector } from './LinkConnector'
import type { RenderLink } from './RenderLink'

const interruptedLinks = new WeakSet<RenderLink>()
const pressedConnectors = new WeakSet<LinkConnector>()

export function hasLinkPress(connector: LinkConnector): boolean {
  return pressedConnectors.has(connector)
}

export function canStartLinkDrag(connector: LinkConnector): boolean {
  if (hasLinkPress(connector)) return false
  if (!connector.isConnecting) return true
  const pending = connector.renderLinks.at(0)
  if (pending && interruptedLinks.has(pending)) connector.reset(true)
  return !connector.isConnecting
}

export function trackLinkPress(connector: LinkConnector, reset: () => void) {
  pressedConnectors.add(connector)
  return finish

  function finish(outcome: 'drop' | 'cancel') {
    const interrupted =
      outcome === 'cancel' && connector.isConnecting
        ? connector.renderLinks.at(0)
        : undefined
    try {
      reset()
      if (interrupted && connector.renderLinks[0] === interrupted) {
        interruptedLinks.add(interrupted)
      }
    } finally {
      pressedConnectors.delete(connector)
    }
  }
}

export function bindLinkDrag(
  pointer: CanvasPointer,
  connector: LinkConnector,
  drop: NonNullable<CanvasPointer['onDragEnd']>,
  cleanup?: () => void,
): void {
  const canvasWindow = pointer.element.ownerDocument.defaultView
  const finish = trackLinkPress(connector, () => connector.reset(true))
  let outcome: 'drop' | 'cancel' = 'cancel'
  canvasWindow?.addEventListener('blur', cancelDrag)
  pointer.onDragEnd = dropLink
  pointer.finally = finalize

  function dropLink(event: CanvasPointerEvent) {
    outcome = 'drop'
    return drop(event)
  }

  function cancelDrag() {
    pointer.reset()
  }

  function finalize() {
    canvasWindow?.removeEventListener('blur', cancelDrag)
    cleanup?.()
    finish(outcome)
  }
}
