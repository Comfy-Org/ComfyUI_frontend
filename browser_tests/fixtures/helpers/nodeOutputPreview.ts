import type { NodeExecutionOutput } from '@comfyorg/api-client/executionTypes'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { Page } from '@playwright/test'

export const addSaveVideo = async (comfyPage: ComfyPage) =>
  (await comfyPage.nodeOps.addNode('SaveVideo', undefined, { x: 300, y: 150 }))
    .id

export async function addSaveImage(comfyPage: ComfyPage) {
  const node = await comfyPage.nodeOps.addNode('SaveImage', undefined, {
    x: 300,
    y: 150,
  })
  return node.id
}

export const output = (filename: string): NodeExecutionOutput => ({
  images: [{ filename, subfolder: '', type: 'output' }],
  animated: [true],
})

export const canvasVideo = (page: Page) =>
  page.evaluate(() => {
    window.app!.canvas.setDirty(true, true)
    const video = document.querySelector<HTMLVideoElement>(
      '.comfy-img-preview video',
    )
    return (
      video && {
        decoded: video.readyState >= HTMLMediaElement.HAVE_CURRENT_DATA,
        portrait: video.videoHeight > video.videoWidth,
      }
    )
  })

export function canvasAnimationImageShown(page: Page, nodeId: NodeId) {
  return page.evaluate((id) => {
    window.app!.canvas.setDirty(true, true)
    const preview = window
      .app!.graph.getNodeById(id)
      ?.widgets?.find((w) => w.name === '$$comfy_animation_preview')
    const img =
      preview && 'element' in preview && preview.element instanceof HTMLElement
        ? preview.element.querySelector('img')
        : null
    return !!img?.checkVisibility() && img.naturalWidth > 0
  }, nodeId)
}

export const videoPreviewSize = (page: Page, nodeId: NodeId) =>
  page.evaluate((id) => {
    const node = window.app!.graph.getNodeById(id)!
    const size = node.widgets
      ?.find((w) => w.name === 'video-preview')
      ?.computeLayoutSize?.(node)
    return {
      minWidth: size?.minWidth,
      minHeight: size?.minHeight ?? 0,
      nodeWidth: node.size[0],
    }
  }, nodeId)
