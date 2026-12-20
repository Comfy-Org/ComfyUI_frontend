import type {
  Bounds,
  RectTuple,
} from '@comfyorg/shared-frontend-utils/geometry'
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
          getComputedStyle(element).visibility !== 'hidden',
      }
    }),
  )
}

type IdentifiedBox = Bounds & { id: string }

export function overlappingBoxPairs(boxes: readonly IdentifiedBox[]) {
  const found: {
    a: string
    b: string
    width: number
    height: number
  }[] = []
  for (let i = 0; i < boxes.length; i++) {
    for (let j = i + 1; j < boxes.length; j++) {
      const a = boxes[i]
      const b = boxes[j]

      const width = Math.min(a.x + a.width, b.x + b.width) - Math.max(a.x, b.x)
      const height =
        Math.min(a.y + a.height, b.y + b.height) - Math.max(a.y, b.y)
      if (width > 1 && height > 1) {
        found.push({ a: a.id, b: b.id, width, height })
      }
    }
  }
  return found
}

function isDrawn(box: NodeBox): boolean {
  return box.drawn
}

function describeOverlap({
  a,
  b,
  width,
  height,
}: ReturnType<typeof overlappingBoxPairs>[number]): string {
  return `${a} and ${b} overlap by ${Math.round(width)}x${Math.round(height)}px`
}

export async function overlappingNodePairs(nodes: Locator): Promise<string[]> {
  const boxes = await readNodeBoxes(nodes)
  return overlappingBoxPairs(boxes.filter(isDrawn)).map(describeOverlap).sort()
}

export function gap(a: RectTuple, b: RectTuple): number {
  const dx = Math.max(0, b[0] - (a[0] + a[2]), a[0] - (b[0] + b[2]))
  const dy = Math.max(0, b[1] - (a[1] + a[3]), a[1] - (b[1] + b[3]))
  return Math.hypot(dx, dy)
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
  nodes: Locator,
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
        box.y + box.height > viewport.height,
    )
    .map((box) => box.id)
    .sort()
}
