import type { Bounds } from '@comfyorg/shared-frontend-utils/geometry'
import type { Locator, Page } from '@playwright/test'

interface NodeBox extends Bounds {
  id: string
  drawn: boolean
}

async function readNodeBoxes(nodes: Locator): Promise<NodeBox[]> {
  return nodes.evaluateAll((elements) =>
    elements.map((element, index) => {
      const rect = element.getBoundingClientRect()
      return {
        id: element.getAttribute('data-node-id') ?? `#${index}`,
        x: rect.x,
        y: rect.y,
        width: rect.width,
        height: rect.height,
        drawn:
          element.getClientRects().length > 0 &&
          rect.width > 0 &&
          rect.height > 0 &&
          getComputedStyle(element).visibility !== 'hidden'
      }
    })
  )
}

export async function overlappingNodePairs(nodes: Locator): Promise<string[]> {
  const boxes = await readNodeBoxes(nodes)

  const found: string[] = []
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]
      if (!a.drawn || !b.drawn) continue

      const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
      const height =
        Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
      if (width > 1 && height > 1) {
        found.push(
          `${a.id} and ${b.id} overlap by ${Math.round(width)}x${Math.round(height)}px`
        )
      }
    }
  }
  return found.sort()
}

export async function nodesWithoutGeometry(nodes: Locator): Promise<string[]> {
  const boxes = await readNodeBoxes(nodes)
  return boxes
    .filter((box) => !box.drawn)
    .map((box) => box.id)
    .sort()
}

export async function nodesOutsideViewport(
  page: Page,
  nodes: Locator
): Promise<string[]> {
  const viewport = page.viewportSize()
  if (!viewport)
    throw new Error('no viewport size; this assertion needs a sized page')

  const boxes = await readNodeBoxes(nodes)
  return boxes
    .filter(
      (box) =>
        !box.drawn ||
        box.x < 0 ||
        box.y < 0 ||
        box.x + box.width > viewport.width ||
        box.y + box.height > viewport.height
    )
    .map((box) => box.id)
    .sort()
}
