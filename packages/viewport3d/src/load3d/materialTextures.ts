import * as THREE from 'three'

export function materialTextures(
  material: THREE.Material,
): Array<[property: string, texture: THREE.Texture]> {
  return Object.entries(material).filter(
    (entry): entry is [string, THREE.Texture] =>
      entry[1] instanceof THREE.Texture,
  )
}

export function setMaterialTexture(
  material: THREE.Material,
  property: string,
  texture: THREE.Texture,
): void {
  if (!Reflect.set(material, property, texture)) {
    throw new TypeError(`Unable to set material texture ${property}`)
  }
}
