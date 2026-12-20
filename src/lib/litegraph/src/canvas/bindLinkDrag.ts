import type { CanvasPointer } from '@/lib/litegraph/src/CanvasPointer'

import type { LinkConnector } from './LinkConnector'
import type { RenderLink } from './RenderLink'

interface LinkPress {
  capturesDisconnect?: () => boolean
  pointerId?: number
  interrupt: () => void
  onInterrupt?: () => void
}

const interruptedLinks = new WeakSet<RenderLink>()
const linkPresses = new WeakMap<LinkConnector, LinkPress>()

export function isOtherLinkPointer(
  connector: LinkConnector,
  event: MouseEvent,
): boolean {
  const owner = linkPresses.get(connector)?.pointerId
  return (
    owner !== undefined && 'pointerId' in event && event.pointerId !== owner
  )
}

export function getLinkPress(connector: LinkConnector) {
  return linkPresses.get(connector)
}

export function canStartLinkDrag(connector: LinkConnector): boolean {
  if (linkPresses.has(connector)) return false
  if (!connector.isConnecting) return true
  const pending = connector.renderLinks.at(0)
  if (!pending || !interruptedLinks.has(pending)) return true
  connector.reset(true)
  return !connector.isConnecting
}

export function canDisconnectSlot(connector: LinkConnector): boolean {
  return !linkPresses.has(connector) || connector.isConnecting
}

export function trackLinkPress(
  connector: LinkConnector,
  reset: () => void,
  {
    started = false,
    capturesDisconnect,
    pointerId,
  }: {
    started?: boolean
    pointerId?: number
    capturesDisconnect?: () => boolean
  } = {},
) {
  const pending =
    !started && connector.isConnecting ? connector.renderLinks.at(0) : undefined
  const press: LinkPress = { pointerId, interrupt, capturesDisconnect }
  linkPresses.set(connector, press)
  let wasInterrupted = false
  return { interrupt, finish, hasPendingLink }

  function hasPendingLink() {
    return pending !== undefined && connector.renderLinks[0] === pending
  }

  function interrupt() {
    wasInterrupted = true
    press.onInterrupt?.()
  }

  function finish() {
    linkPresses.delete(connector)
    const interrupted =
      wasInterrupted && connector.isConnecting
        ? connector.renderLinks.at(0)
        : undefined
    if (hasPendingLink()) return
    reset()
    if (interrupted && connector.renderLinks[0] === interrupted)
      interruptedLinks.add(interrupted)
  }
}

export function bindLinkDrag(
  pointer: CanvasPointer,
  connector: LinkConnector,
  drop: NonNullable<CanvasPointer['onDragEnd']>,
  { cleanup, started }: { cleanup?: () => void; started?: boolean } = {},
): void {
  const canvasWindow = pointer.element.ownerDocument.defaultView
  const press = trackLinkPress(connector, () => connector.reset(true), {
    started,
    pointerId: pointer.pointerId,
  })
  canvasWindow?.addEventListener('blur', cancelDrag)
  pointer.onDragEnd = (event) => {
    if (!press.hasPendingLink()) return drop(event)
  }
  pointer.finally = finalize

  function cancelDrag() {
    press.interrupt()
    pointer.reset()
  }

  function finalize() {
    canvasWindow?.removeEventListener('blur', cancelDrag)
    cleanup?.()
    press.finish()
  }
}
