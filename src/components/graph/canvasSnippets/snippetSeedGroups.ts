interface SeedNode {
  type: string
}

const PREFERRED: [RegExp, number][] = [
  [/^KSampler/, 1],
  [/CLIPTextEncode/, 2],
  [/VAEDecode|SaveImage|PreviewImage/, 2],
  [/EmptyLatent|Loader/, 1]
]

/**
 * Up to `count` node groups to seed snippets on: the sampler, the prompts,
 * the output and a loader when the graph has them, then any nodes left.
 */
export function seedGroups<T extends SeedNode>(
  nodes: readonly T[],
  count: number
): T[][] {
  const used = new Set<T>()
  const take = (picked: T[]) => {
    picked.forEach((node) => used.add(node))
    return picked
  }
  const groups = PREFERRED.flatMap(([pattern, most]) => {
    const picked = nodes
      .filter((node) => !used.has(node) && pattern.test(node.type))
      .slice(0, most)
    return picked.length ? [take(picked)] : []
  })
  for (const node of nodes) {
    if (groups.length >= count) break
    if (!used.has(node)) groups.push(take([node]))
  }
  return groups.slice(0, count)
}
