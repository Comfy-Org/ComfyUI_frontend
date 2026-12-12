import type { LinkSegment } from '@comfyorg/graph-model/interfaces'

import type { Reroute } from '@/lib/litegraph/src/Reroute'

export const TILES_PER_LAYER = 24

export interface TilePicture {
  surface: HTMLCanvasElement | undefined
  paths: LinkSegment[]
  reroutes: Reroute[]
}

export class Layer {
  readonly tiles = new Map<string, TilePicture>()
  fresh = new Set<string>()
  scene = 0

  constructor(
    readonly zoom: number,
    readonly worldSize: number
  ) {}

  /** Tiles on screen, which are never dropped to make room. */
  minimum = 0

  restart(scene: number): void {
    this.scene = scene
    this.fresh = new Set()
    this.clear()
  }

  /** Marks a tile as just used, so the least recently shown tiles are dropped first. */
  touch(key: string): void {
    const picture = this.tiles.get(key)
    if (!picture) return
    this.tiles.delete(key)
    this.tiles.set(key, picture)
  }

  keep(key: string, picture: TilePicture): void {
    const old = this.tiles.get(key)
    if (old === picture) {
      this.touch(key)
      return
    }
    release(old)
    this.tiles.delete(key)
    this.tiles.set(key, picture)
    for (const [oldest, dropped] of this.tiles) {
      if (this.tiles.size <= Math.max(TILES_PER_LAYER, this.minimum)) break
      release(dropped)
      this.tiles.delete(oldest)
      this.fresh.delete(oldest)
    }
  }

  clear(): void {
    for (const picture of this.tiles.values()) release(picture)
    this.tiles.clear()
  }
}

export function release(picture: TilePicture | undefined): void {
  if (!picture?.surface) return
  picture.surface.width = 0
  picture.surface.height = 0
}
