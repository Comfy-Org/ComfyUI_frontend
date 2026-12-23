import { zTaskOutput } from '@comfyorg/api-client/executionTypes'
import type { ResultItem } from '@comfyorg/api-client/executionTypes'
import { zPromptResponse } from '@comfyorg/ingest-types/zod'
import { comfyExpect as expect } from '@e2e/fixtures/ComfyPage'
import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import type { Response } from '@playwright/test'
import { z } from 'zod'

const zLegacyHistoryResponse = z.record(
  z.string(),
  z.object({
    status: z.object({
      completed: z.boolean(),
      status_str: z.string(),
    }),
    outputs: zTaskOutput.optional(),
  }),
)

type OutputEvidence = {
  promptId: string
  filename: string
  width: number
  height: number
  rgb: [number, number, number]
}

type OutputImage = Required<Pick<ResultItem, 'filename' | 'subfolder' | 'type'>>

type EndpointOptions = {
  comfyPage: ComfyPage
  targetId: string
  originId: string
}

type SanitySnapshot = {
  nodes: Array<{
    id: string
    type: string
    position: [number, number]
    collapsed: boolean
    widgets: unknown[]
  }>
  links: Array<{
    originId: string
    originSlot: number
    targetId: string
    targetSlot: number
  }>
  groups: Array<{
    title: string
    color: string | undefined
    position: [number, number]
    size: [number, number]
  }>
}

export async function getSanitySnapshot(
  comfyPage: ComfyPage,
): Promise<SanitySnapshot> {
  return comfyPage.page.evaluate(() => ({
    nodes: window
      .app!.graph.nodes.map((node) => ({
        id: String(node.id),
        type: node.type,
        position: [node.pos[0], node.pos[1]] satisfies [number, number],
        collapsed: node.flags.collapsed ?? false,
        widgets: (node.widgets ?? []).map((widget) => widget.value),
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    links: [...window.app!.graph.links.values()]
      .map((link) => ({
        originId: String(link.origin_id),
        originSlot: link.origin_slot,
        targetId: String(link.target_id),
        targetSlot: link.target_slot,
      }))
      .sort((left, right) =>
        `${left.originId}:${left.originSlot}:${left.targetId}:${left.targetSlot}`.localeCompare(
          `${right.originId}:${right.originSlot}:${right.targetId}:${right.targetSlot}`,
        ),
      ),
    groups: window
      .app!.graph.groups.map((group) => ({
        title: group.title,
        color: group.color,
        position: [group.pos[0], group.pos[1]] satisfies [number, number],
        size: [group.size[0], group.size[1]] satisfies [number, number],
      }))
      .sort((left, right) => left.title.localeCompare(right.title)),
  }))
}

async function readOutputImage(comfyPage: ComfyPage, outputImage: OutputImage) {
  return comfyPage.page.evaluate(async (outputImage) => {
    const query = new URLSearchParams(outputImage)
    const imageResponse = await fetch(`/api/view?${query}`)
    if (!imageResponse.ok) {
      throw new Error(`image request failed: ${imageResponse.status}`)
    }
    const bytes = new Uint8Array(await imageResponse.clone().arrayBuffer())
    const view = new DataView(bytes.buffer)
    const bitmap = await createImageBitmap(await imageResponse.blob())
    const canvas = new OffscreenCanvas(1, 1)
    const context = canvas.getContext('2d')!
    context.drawImage(bitmap, 0, 0)
    const pixel = context.getImageData(0, 0, 1, 1).data
    return {
      filename: outputImage.filename,
      width: view.getUint32(16),
      height: view.getUint32(20),
      rgb: [pixel[0], pixel[1], pixel[2]] satisfies [number, number, number],
    }
  }, outputImage)
}

function findCompletedImage(body: unknown, promptId: string) {
  const history = zLegacyHistoryResponse.parse(body)
  if (!Object.hasOwn(history, promptId)) return null
  const entry = history[promptId]
  if (!entry.status.completed) return null
  if (entry.status.status_str !== 'success') {
    throw new Error(`prompt ${promptId} ended with ${entry.status.status_str}`)
  }
  const image = Object.values(entry.outputs ?? {})
    .flatMap((node) => node.images ?? [])
    .at(0)
  if (!image?.filename || typeof image.subfolder !== 'string' || !image.type) {
    return null
  }
  return {
    filename: image.filename,
    subfolder: image.subfolder,
    type: image.type,
  }
}

export function isPromptPostResponse(response: Response): boolean {
  return (
    response.request().method() === 'POST' &&
    new URL(response.url()).pathname.endsWith('/prompt')
  )
}

export async function queueAndReadPng(
  comfyPage: ComfyPage,
): Promise<OutputEvidence> {
  const responsePromise = comfyPage.page.waitForResponse(isPromptPostResponse)
  await comfyPage.command.executeCommand('Comfy.QueuePrompt')
  const response = await responsePromise
  expect(response.status(), await response.text()).toBe(200)
  const body = zPromptResponse.parse(await response.json())
  expect(body.prompt_id).toEqual(expect.any(String))
  const promptId = body.prompt_id!
  let completed: Omit<OutputEvidence, 'promptId'> | null = null
  await expect
    .poll(
      async () => {
        const historyResponse = await comfyPage.page.evaluate(async (id) => {
          const response = await fetch(`/api/history/${id}`)
          return {
            ok: response.ok,
            status: response.status,
            body: await response.json(),
          }
        }, promptId)
        if (!historyResponse.ok) return null
        const outputImage = findCompletedImage(historyResponse.body, promptId)
        if (!outputImage) return null
        completed = await readOutputImage(comfyPage, outputImage)
        return completed
      },
      { timeout: 30_000 },
    )
    .not.toBeNull()
  expect(completed!.rgb).toEqual([0x33, 0x66, 0x99])
  return {
    promptId,
    ...completed!,
  }
}

export async function setMiddleNodeMode(comfyPage: ComfyPage, mode: 0 | 2) {
  await comfyPage.page.evaluate((value) => {
    const node = window.app!.graph.nodes.find(({ id }) => String(id) === '2')!
    node.mode = value
    node.graph?.setDirtyCanvas(true, true)
  }, mode)
}

export async function expectEndpoint({
  comfyPage,
  targetId,
  originId,
}: EndpointOptions) {
  await expect
    .poll(() =>
      comfyPage.page.evaluate((id) => {
        const graph = window.app!.graph
        const target = graph.nodes.find((node) => String(node.id) === id)!
        const link = graph.links.get(target.inputs[0].link!)
        return (
          link && {
            linkCount: graph.links.size,
            originId: String(link.origin_id),
            targetId: String(link.target_id),
          }
        )
      }, targetId),
    )
    .toEqual({ linkCount: 2, originId, targetId })
}

export async function expectRenderedEndpoint({
  comfyPage,
  targetId,
  originId,
}: EndpointOptions) {
  await comfyPage.nextFrame()
  await expect
    .poll(() =>
      comfyPage.page.evaluate((targetId) => {
        return [
          ...new Set(
            [...window.app!.canvas.renderedPaths]
              .filter(
                (segment) =>
                  'origin_id' in segment &&
                  'target_id' in segment &&
                  String(segment.target_id) === targetId,
              )
              .map((segment) => String(segment.origin_id)),
          ),
        ].sort()
      }, targetId),
    )
    .toEqual([originId])
}
