import type { LGraph } from '@comfyorg/litegraph/litegraph'
import { LiteGraph } from '@comfyorg/litegraph/litegraph'

import type { GraphView } from '@/platform/cloud/signedOutPreview/sharedGraphView'
import { sharedGraphView } from '@/platform/cloud/signedOutPreview/sharedGraphView'
import { useApp } from '@/scripts/appInstance'

const HOST_ID = 'share-snapshot'
const FADE_MS = 150
const CAMERA_WAIT_MS = 3000
const SETTLE_WAIT_MS = 10000
const QUIET_MS = 300

function snapshotViewForThisWindow(): GraphView | undefined {
  const served = window.__SHARE_SNAPSHOT__
  const [width, height] = served?.viewport ?? []
  return width === window.innerWidth && height === window.innerHeight
    ? served?.view
    : undefined
}

function waitFor(check: () => boolean, timeoutMs: number): Promise<void> {
  const start = performance.now()
  return new Promise((resolve) => {
    const poll = () =>
      check() || performance.now() - start > timeoutMs
        ? resolve()
        : requestAnimationFrame(poll)
    poll()
  })
}

const nextFrame = () =>
  new Promise<void>((resolve) => requestAnimationFrame(() => resolve()))

function hasPicturePreview(nodeId: string): boolean {
  const node = document.querySelector(`[data-node-id="${CSS.escape(nodeId)}"]`)
  if (!node) return false
  if (node.querySelector('[data-testid="error-loading-image"]')) return true
  const image = node.querySelector<HTMLImageElement>(
    'img[data-testid="main-image"]',
  )
  return !!image && image.complete && image.naturalWidth > 0
}

function pageIsLoadingMedia(pictureNodeIds: readonly string[]): boolean {
  return (
    pictureNodeIds.some((id) => !hasPicturePreview(id)) ||
    document.querySelector('[aria-busy="true"]') !== null ||
    Array.from(document.querySelectorAll('img')).some(
      (image) => !image.complete,
    )
  )
}

function pictureLoaderIds(graph: LGraph): string[] {
  if (!LiteGraph.vueNodesMode) return []
  return graph.nodes
    .filter((node) =>
      node.widgets?.some(
        (widget) =>
          widget.name === 'image' &&
          typeof widget.value === 'string' &&
          widget.value !== '',
      ),
    )
    .map((node) => String(node.id))
}

async function waitForMediaSettled(graph: LGraph) {
  const pictureNodeIds = pictureLoaderIds(graph)
  const start = performance.now()
  let quietSince = start
  while (performance.now() - start < SETTLE_WAIT_MS) {
    await nextFrame()
    const now = performance.now()
    if (pageIsLoadingMedia(pictureNodeIds)) quietSince = now
    else if (now - quietSince >= QUIET_MS) return
  }
}

export function markSharedGraphLoaded() {
  const served = window.__SHARE_SNAPSHOT__
  if (served) served.graphLoaded = true
}

export function removeShareSnapshot(fadeMs = 0) {
  const served = window.__SHARE_SNAPSHOT__
  if (served) {
    served.status = 'done'
    served.release?.()
  }
  const host = document.getElementById(HOST_ID)
  if (!host) return
  host.removeAttribute('id')
  host.style.pointerEvents = 'none'
  if (!fadeMs) return host.remove()
  host.style.transition = `opacity ${fadeMs}ms ease-out`
  host.style.opacity = '0'
  window.setTimeout(() => host.remove(), fadeMs)
}

export async function showSharedGraph(saved: GraphView | undefined) {
  try {
    const app = useApp()
    const graph = app.rootGraph
    await waitFor(() => !app.hasPendingCamera(graph), CAMERA_WAIT_MS)
    const view =
      snapshotViewForThisWindow() ??
      sharedGraphView(graph, app.canvas.canvas, saved)
    if (view) {
      app.canvas.ds.scale = view.scale
      app.canvas.ds.offset = view.offset
      app.canvas.setDirty(true, true)
    }
    if (document.getElementById(HOST_ID)) await waitForMediaSettled(graph)
  } finally {
    removeShareSnapshot(FADE_MS)
  }
}
