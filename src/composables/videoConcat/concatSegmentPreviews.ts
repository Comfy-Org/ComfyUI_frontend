import { resultItemType } from '@comfyorg/graph-model/resultItemTypeSchema'
import type { LGraphNode } from '@comfyorg/litegraph/litegraph'
import { executionIdFromState } from '@comfyorg/litegraph/utils/graphTraversalUtil'
import { z } from 'zod'

import { api } from '@/scripts/api'

const zSegmentPreview = z
  .tuple([
    z.string(),
    z.tuple([z.string(), z.number()]).nullish(),
    z.object({
      filename: z.string(),
      subfolder: z.string().default(''),
      type: resultItemType,
    }),
  ])
  .transform(([name, source, file]) => ({ name, source, ...file }))

type SegmentPreview = z.output<typeof zSegmentPreview>

export function parseSegmentPreviews(value: unknown): SegmentPreview[] {
  const parsed = z.array(zSegmentPreview).safeParse(value)
  return parsed.success ? parsed.data : []
}

function executionIdOf(node: LGraphNode): string | undefined {
  const graph = node.graph
  if (!graph) return undefined
  return (
    executionIdFromState(graph.rootGraph, { id: node.id, graphId: graph.id }) ??
    undefined
  )
}

export function segmentPreviewUrl(
  previews: readonly SegmentPreview[],
  source: { node: LGraphNode; slot?: number } | undefined,
): string | undefined {
  const executionId = source && executionIdOf(source.node)
  if (!source || !executionId) return undefined
  const preview = previews.find(
    ({ source: origin }) =>
      origin?.[0] === executionId &&
      (source.slot === undefined || origin[1] === source.slot),
  )
  if (!preview) return undefined
  const { filename, subfolder, type } = preview
  return api.apiURL(
    `/view?${new URLSearchParams({ filename, subfolder, type })}`,
  )
}
