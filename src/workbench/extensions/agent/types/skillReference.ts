import type { SkillPack } from '@/platform/skills/types'

export type SkillReferenceMetadata = Pick<SkillPack, 'name' | 'description'>

export interface SkillReference extends SkillReferenceMetadata {
  textOffset: number
  workflowIndex?: number
}
