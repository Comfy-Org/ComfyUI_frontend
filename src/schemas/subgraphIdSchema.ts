import { z } from 'zod'

export const zSubgraphId = z.guid()

type SubgraphId = z.infer<typeof zSubgraphId>

export function isUuidShapedSubgraphId(value: unknown): value is SubgraphId {
  return zSubgraphId.safeParse(value).success
}
