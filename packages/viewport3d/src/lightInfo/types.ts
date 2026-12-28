import type { Vector3 as Vec3 } from '@comfyorg/shared-frontend-utils/geometry'
export type LightInfoType = 'directional' | 'point' | 'spot'
export type { Vector3 as Vec3 } from '@comfyorg/shared-frontend-utils/geometry'

export interface LightInfoEntry {
  type: LightInfoType
  color: string
  intensity: number
  position: Vec3
  target?: Vec3
  range?: number
  innerConeAngle?: number
  outerConeAngle?: number
  radius?: number
  castShadow?: boolean
}

export interface LightEnvironment {
  color: string
  groundColor?: string
  intensity: number
}

export interface LightInfoSet {
  lights: LightInfoEntry[]
  environment?: LightEnvironment
}

export const LIGHT_TYPES: readonly LightInfoType[] = [
  'directional',
  'point',
  'spot',
]

export const LIGHT_TYPE_LABEL_KEYS: Record<LightInfoType, string> = {
  directional: 'lightInfo.directional',
  point: 'lightInfo.point',
  spot: 'lightInfo.spot',
}

export function createDefaultLight(type: LightInfoType): LightInfoEntry {
  if (type === 'point') {
    return {
      type,
      color: '#ffffff',
      intensity: 25,
      position: { x: 1.2, y: 2, z: 1.2 },
      radius: 0.1,
    }
  }
  if (type === 'spot') {
    return {
      type,
      color: '#ffffff',
      intensity: 25,
      position: { x: 1.2, y: 2, z: 1.2 },
      target: { x: 0, y: 0, z: 0 },
      innerConeAngle: 30,
      outerConeAngle: 45,
      radius: 0.1,
    }
  }
  return {
    type: 'directional',
    color: '#ffffff',
    intensity: 1.5,
    position: { x: 0, y: 1.8, z: 1.8 },
    target: { x: 0, y: 0, z: 0 },
    radius: 0.5,
  }
}

function cloneLight(light: LightInfoEntry): LightInfoEntry {
  return {
    ...light,
    position: { ...light.position },
    ...(light.target ? { target: { ...light.target } } : {}),
  }
}

export function cloneLights(lights: LightInfoEntry[]): LightInfoEntry[] {
  return lights.map(cloneLight)
}

export function lightTarget(light: LightInfoEntry): Vec3 {
  return light.target ?? { x: 0, y: 0, z: 0 }
}
