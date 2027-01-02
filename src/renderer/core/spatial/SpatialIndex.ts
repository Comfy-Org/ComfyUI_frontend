import type { Bounds } from '@comfyorg/shared-frontend-utils/geometry'

import {
  PERFORMANCE_CONFIG,
  QUADTREE_CONFIG,
} from '@/renderer/core/layout/constants'
import type { NodeId } from '@/renderer/core/layout/types'

import { QuadTree } from './QuadTree'

interface CacheEntry<TId> {
  result: TId[]
  timestamp: number
}

export class SpatialIndexManager<TId extends string | number = NodeId> {
  private quadTree: QuadTree<TId>
  private queryCache: Map<string, CacheEntry<TId>>
  private cacheSize = 0

  constructor(bounds?: Bounds) {
    this.quadTree = new QuadTree<TId>(
      bounds ?? QUADTREE_CONFIG.DEFAULT_BOUNDS,
      {
        maxDepth: QUADTREE_CONFIG.MAX_DEPTH,
        maxItemsPerNode: QUADTREE_CONFIG.MAX_ITEMS_PER_NODE,
      },
    )
    this.queryCache = new Map()
  }

  insert(nodeId: TId, bounds: Bounds): void {
    this.quadTree.insert(String(nodeId), bounds, nodeId)
    this.invalidateCache()
  }

  update(nodeId: TId, bounds: Bounds): void {
    this.quadTree.update(String(nodeId), bounds)
    this.invalidateCache()
  }

  batchUpdate(updates: Array<{ nodeId: TId; bounds: Bounds }>): void {
    for (const { nodeId, bounds } of updates) {
      this.quadTree.update(String(nodeId), bounds)
    }
    this.invalidateCache()
  }

  remove(nodeId: TId): void {
    this.quadTree.remove(String(nodeId))
    this.invalidateCache()
  }

  query(bounds: Bounds): TId[] {
    const cacheKey = this.getCacheKey(bounds)
    const cached = this.queryCache.get(cacheKey)

    if (cached) {
      const age = Date.now() - cached.timestamp
      if (age < PERFORMANCE_CONFIG.SPATIAL_CACHE_TTL) {
        return cached.result
      }
      this.queryCache.delete(cacheKey)
      this.cacheSize--
    }

    const result = this.quadTree.query(bounds)

    this.addToCache(cacheKey, result)

    return result
  }

  clear(): void {
    this.quadTree.clear()
    this.invalidateCache()
  }

  get size(): number {
    return this.quadTree.size
  }

  getDebugInfo() {
    return {
      quadTreeInfo: this.quadTree.getDebugInfo(),
      cacheSize: this.cacheSize,
      cacheEntries: this.queryCache.size,
    }
  }

  private getCacheKey(bounds: Bounds): string {
    return `${bounds.x},${bounds.y},${bounds.width},${bounds.height}`
  }

  private addToCache(key: string, result: TId[]): void {
    if (this.cacheSize >= PERFORMANCE_CONFIG.SPATIAL_CACHE_MAX_SIZE) {
      const oldestKey = this.findOldestCacheEntry()
      if (oldestKey) {
        this.queryCache.delete(oldestKey)
        this.cacheSize--
      }
    }

    this.queryCache.set(key, {
      result,
      timestamp: Date.now(),
    })
    this.cacheSize++
  }

  private findOldestCacheEntry(): string | null {
    let oldestKey: string | null = null
    let oldestTime = Infinity

    for (const [key, entry] of this.queryCache) {
      if (entry.timestamp < oldestTime) {
        oldestTime = entry.timestamp
        oldestKey = key
      }
    }

    return oldestKey
  }

  private invalidateCache(): void {
    this.queryCache.clear()
    this.cacheSize = 0
  }
}
