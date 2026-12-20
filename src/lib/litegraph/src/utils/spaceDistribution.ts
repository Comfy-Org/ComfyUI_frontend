export interface SpaceRequest {
  minSize: number
  maxSize?: number
}

export function distributeSpace(
  totalSpace: number,
  requests: SpaceRequest[],
): number[] {
  if (requests.length === 0) return []

  const totalMinSize = requests.reduce((sum, req) => sum + req.minSize, 0)

  if (totalSpace < totalMinSize) {
    return requests.map((req) => req.minSize)
  }

  let allocations = requests.map((req) => ({
    computedSize: req.minSize,
    maxSize: req.maxSize ?? Infinity,
    remaining: (req.maxSize ?? Infinity) - req.minSize,
  }))

  let remainingSpace = totalSpace - totalMinSize

  while (
    remainingSpace > 0 &&
    allocations.some((alloc) => alloc.remaining > 0)
  ) {
    const growableItems = allocations.filter(
      (alloc) => alloc.remaining > 0,
    ).length

    if (growableItems === 0) break

    const sharePerItem = remainingSpace / growableItems

    let spaceUsedThisRound = 0

    allocations = allocations.map((alloc) => {
      if (alloc.remaining <= 0) return alloc

      const growth = Math.min(sharePerItem, alloc.remaining)
      spaceUsedThisRound += growth

      return {
        ...alloc,
        computedSize: alloc.computedSize + growth,
        remaining: alloc.remaining - growth,
      }
    })

    remainingSpace -= spaceUsedThisRound

    if (spaceUsedThisRound === 0) break
  }

  return allocations.map(({ computedSize }) => computedSize)
}
