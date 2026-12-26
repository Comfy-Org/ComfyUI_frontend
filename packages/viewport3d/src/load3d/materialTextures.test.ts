import * as THREE from 'three'
import { describe, expect, it } from 'vitest'

import { materialTextures, setMaterialTexture } from './materialTextures'

describe('materialTextures', () => {
  it('lists every texture slot a material holds', () => {
    const map = new THREE.Texture()
    const normalMap = new THREE.Texture()
    const material = new THREE.MeshStandardMaterial({ map, normalMap })

    expect(materialTextures(material)).toEqual([
      ['map', map],
      ['normalMap', normalMap],
    ])
  })
})

describe('setMaterialTexture', () => {
  it('replaces the texture in a slot', () => {
    const material = new THREE.MeshStandardMaterial()
    const texture = new THREE.Texture()

    setMaterialTexture(material, 'map', texture)

    expect(material.map).toBe(texture)
  })

  it('throws when the slot cannot be written', () => {
    const material = new THREE.MeshStandardMaterial()
    Object.defineProperty(material, 'map', { value: null, writable: false })

    expect(() =>
      setMaterialTexture(material, 'map', new THREE.Texture()),
    ).toThrow(TypeError)
  })
})
