import type { Locator } from '@playwright/test'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'

interface LinkEnds {
  sourceTitle: string
  targetTitle: string
  inputName: string
}

export class LinkRenderHelper {
  public readonly lightsLayer: Locator

  constructor(private readonly comfyPage: ComfyPage) {
    this.lightsLayer = comfyPage.page.getByTestId(TestIds.canvas.linkLights)
  }

  async midpointY(ends: LinkEnds): Promise<number> {
    const handle = await this.comfyPage.page.waitForFunction(
      ({ sourceTitle, targetTitle, inputName }) => {
        const graph = window.app?.graph
        if (!graph) return null
        const source = graph.nodes.find((node) => node.title === sourceTitle)
        const target = graph.nodes.find((node) => node.title === targetTitle)
        if (!source || !target) return null
        const inputIndex = target.inputs.findIndex(
          (slot) => slot.name === inputName
        )
        const link = [...graph.links.values()].find(
          (candidate) =>
            candidate.origin_id === source.id &&
            candidate.target_id === target.id &&
            candidate.target_slot === inputIndex
        )
        return link?.path ? link._pos[1] : null
      },
      ends
    )
    const midpointY = await handle.jsonValue()
    if (midpointY === null) throw new Error('Rendered link was not found')
    return midpointY
  }

  async lightsPicture(): Promise<number> {
    return await this.lightsLayer.evaluate((layer) => {
      if (!(layer instanceof HTMLCanvasElement)) return 0
      const pixels = layer
        .getContext('2d')
        ?.getImageData(0, 0, layer.width, layer.height).data
      if (!pixels) return 0
      let fingerprint = 0
      for (let i = 0; i < pixels.length; i += 4) {
        if (pixels[i + 3] === 0) continue
        fingerprint =
          (Math.imul(fingerprint, 31) + i + pixels[i] + pixels[i + 3]) | 0
      }
      return fingerprint
    })
  }
}
