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
  if (!pending || !interruptedLinks.has(pending)) return true
  connector.reset(true)
  return !connector.isConnecting
}

export function canDisconnectInput(connector: LinkConnector): boolean {
  if (linkPresses.has(connector)) return connector.isConnecting
  return canStartLinkDrag(connector)
}

export function trackLinkPress(
  connector: LinkConnector,
  reset: () => void,
  { started = false }: { started?: boolean } = {},
) {
  const pending =
    !started && connector.isConnecting ? connector.renderLinks.at(0) : undefined
  const press: { onBlur?: () => void } = {}
  linkPresses.set(connector, press)
  let blurred = false
  return { blur, finish }

  function blur() {
    blurred = true
    press.onBlur?.()
  }

  function finish() {
    linkPresses.delete(connector)
    const interrupted =
      blurred && connector.isConnecting
        ? connector.renderLinks.at(0)
        : undefined
    if (interrupted && interrupted === pending) return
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
  })
  canvasWindow?.addEventListener('blur', cancelDrag)
  pointer.onDragEnd = drop
  pointer.finally = finalize

  function cancelDrag() {
    press.blur()
    pointer.reset()
  }

  function finalize() {
    canvasWindow?.removeEventListener('blur', cancelDrag)
    cleanup?.()
    press.finish()
  }
}
