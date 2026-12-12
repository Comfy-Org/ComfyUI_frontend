import { describe, expect, it } from 'vitest'

import { Layer, release } from '@/lib/litegraph/src/canvas/wireTileLayer'
import type { TilePicture } from '@/lib/litegraph/src/canvas/wireTileLayer'

function picture(): TilePicture {
  const surface = document.createElement('canvas')
  surface.width = 8
  surface.height = 8
  return { surface, paths: [], reroutes: [] }
}

describe('Layer', () => {
  it('drops the least recently shown tiles past its limit and frees them', () => {
    const layer = new Layer(1, 1024)
    const first = picture()
    layer.keep('0,0', first)
    for (let index = 1; index <= 24; index++)
      layer.keep(`${index},0`, picture())

    expect(layer.tiles.has('0,0')).toBe(false)
    expect(first.surface?.width).toBe(0)
  })

  it('keeps a tile that was just shown', () => {
    const layer = new Layer(1, 1024)
    const shown = picture()
    layer.keep('0,0', shown)
    for (let index = 1; index < 24; index++) layer.keep(`${index},0`, picture())
    layer.touch('0,0')
    layer.keep('24,0', picture())

    expect(layer.tiles.has('0,0')).toBe(true)
    expect(layer.tiles.has('1,0')).toBe(false)
  })

  it('drops and frees its pictures when the scene changes, so none is shown stale', () => {
    const layer = new Layer(1, 1024)
    const old = picture()
    layer.keep('0,0', old)
    layer.fresh.add('0,0')
    layer.restart(7)

    expect(layer.scene).toBe(7)
    expect(layer.fresh.size).toBe(0)
    expect(layer.tiles.size).toBe(0)
    expect(old.surface?.width).toBe(0)
  })

  it('frees a picture it releases', () => {
    const tile = picture()
    release(tile)
    expect(tile.surface?.width).toBe(0)
  })

  it('ignores touching a tile it does not hold', () => {
    const layer = new Layer(1, 1024)
    layer.touch('5,5')

    expect(layer.tiles.size).toBe(0)
  })

  it('keeps a picture that is stored again under the same key drawable', () => {
    const layer = new Layer(1, 1024)
    const tile = picture()
    layer.keep('0,0', tile)
    layer.keep('0,0', tile)

    expect(layer.tiles.get('0,0')).toBe(tile)
    expect(tile.surface?.width).toBe(8)
  })
})
