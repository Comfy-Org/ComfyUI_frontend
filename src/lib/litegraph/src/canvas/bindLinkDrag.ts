import type { CanvasPointer } from '@/lib/litegraph/src/CanvasPointer'
import type { LinkConnector } from './LinkConnector'
import type { RenderLink } from './RenderLink'

const interruptedLinks = new WeakSet<RenderLink>()
const linkPresses = new WeakMap<LinkConnector, { onBlur?: () => void }>()

export function getLinkPress(connector: LinkConnector) {
  return linkPresses.get(connector)
}

export function canStartLinkDrag(connector: LinkConnector): boolean {
  if (linkPresses.has(connector)) return false
  if (!connector.isConnecting) return true
  const pending = connector.renderLinks.at(0)
  if (pending && interruptedLinks.has(pending)) connector.reset(true)
  return !connector.isConnecting
}

export function canDisconnectInput(connector: LinkConnector): boolean {
  if (linkPresses.has(connector)) return connector.isConnecting
  return canStartLinkDrag(connector)
}

export function trackLinkPress(connector: LinkConnector, reset: () => void) {
  let canvasDrop: Event | undefined
  connector.events.addEventListener('dropped-on-canvas', recordDrop)
  linkPresses.set(connector, {})
  return finish

  function recordDrop(event: Event) {
    canvasDrop = event
  }

  function finish() {
    connector.events.removeEventListener('dropped-on-canvas', recordDrop)
    const interrupted =
      !canvasDrop?.defaultPrevented && connector.isConnecting
        ? connector.renderLinks.at(0)
        : undefined
    try {
      reset()
      if (interrupted && connector.renderLinks[0] === interrupted) {
        interruptedLinks.add(interrupted)
      }
    } finally {
      linkPresses.delete(connector)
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
  canvasWindow?.addEventListener('blur', cancelDrag)
  pointer.onDragEnd = drop
  pointer.finally = finalize

  function cancelDrag() {
    getLinkPress(connector)?.onBlur?.()
    pointer.reset()
  }

  function finalize() {
    canvasWindow?.removeEventListener('blur', cancelDrag)
    cleanup?.()
    finish()
  }
}
