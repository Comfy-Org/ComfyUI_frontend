import type { AgentStarterPromptId } from '@comfyorg/telemetry/types'

import { hashPath } from '@/platform/workflow/persistence/base/hashUtil'

export const STARTER_PROMPT_IDS = [
  'slot_1',
  'slot_2',
  'slot_3',
  'slot_4',
  'slot_5',
] as const satisfies readonly AgentStarterPromptId[]

export interface AgentStarterPromptAttribution {
  promptId: AgentStarterPromptId
  promptIndex: number
  promptCount: number
  visiblePromptCount: number
  promptTextHash: string
  locale: string
}

export interface AgentStarterPromptSource {
  id: AgentStarterPromptId
  clickId: string
}

export function starterPromptIdAt(index: number): AgentStarterPromptId {
  return STARTER_PROMPT_IDS[index] ?? 'unregistered'
}

export function starterPromptAttribution(
  text: string,
  index: number,
  count: number,
  locale: string,
  visibleCount: number = count,
): AgentStarterPromptAttribution {
  return {
    promptId: starterPromptIdAt(index),
    promptIndex: index,
    promptCount: count,
    visiblePromptCount: visibleCount,
    promptTextHash: hashPath(text),
    locale,
  }
}
