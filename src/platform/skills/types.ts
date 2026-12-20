import type {
  AgentBuiltinSkill,
  AgentSkill,
  AgentSkillPublishRequest,
} from '@comfyorg/ingest-types'

export type SkillPack = AgentSkill

export type BuiltinSkill = AgentBuiltinSkill

export type SkillPackPublishRequest = AgentSkillPublishRequest

export const MAX_DESCRIPTION_CODE_POINTS = 1024
export const MAX_NAME_LENGTH = 64

export const PACK_NAME_PATTERN = /^[A-Za-z0-9._-]*[A-Za-z0-9_-][A-Za-z0-9._-]*$/

export const CONTROL_CHARACTERS = /[\p{Cc}\u2028\u2029]/u

export function utf8ByteLength(value: string): number {
  return new TextEncoder().encode(value).length
}

export function codePointLength(value: string): number {
  return Array.from(value).length
}
