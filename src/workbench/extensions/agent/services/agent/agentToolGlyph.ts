import { upperFirst } from 'es-toolkit'

import type { PartState, ToolPart } from './agentMessageParts'
import { isUnconfirmedCanvasWrite } from './agentMessageParts'

interface KnownTool {
  labelKey: string
  activeLabelKey: string
  icon: string
}

const KNOWN_TOOLS: Record<string, KnownTool> = {
  new_tab: {
    labelKey: 'agent.toolOpenedNewTab',
    activeLabelKey: 'agent.toolOpeningNewTab',
    icon: 'icon-[lucide--plus]',
  },
  switch_tab: {
    labelKey: 'agent.toolSwitchedTabs',
    activeLabelKey: 'agent.toolSwitchingTabs',
    icon: 'icon-[lucide--arrow-left-right]',
  },
  remember: {
    labelKey: 'agent.toolSavedPreference',
    activeLabelKey: 'agent.toolSavingPreference',
    icon: 'icon-[lucide--save]',
  },
  forget: {
    labelKey: 'agent.toolForgotPreference',
    activeLabelKey: 'agent.toolForgettingPreference',
    icon: 'icon-[lucide--circle-question-mark]',
  },
  set_extension_enabled: {
    labelKey: 'agent.toolSwitchedNodePack',
    activeLabelKey: 'agent.toolSwitchingNodePack',
    icon: 'icon-[lucide--package]',
  },
  remove_extension: {
    labelKey: 'agent.toolRemovedNodePack',
    activeLabelKey: 'agent.toolRemovingNodePack',
    icon: 'icon-[lucide--package-minus]',
  },
}

function knownTool(name: string): KnownTool | undefined {
  return Object.hasOwn(KNOWN_TOOLS, name) ? KNOWN_TOOLS[name] : undefined
}

export function toolUsesOutcomeCopy(name: string): boolean {
  return knownTool(name) !== undefined
}

export function toolLabel(
  name: string,
  state: PartState,
  translate: (key: string) => string,
): string {
  const known = knownTool(name)
  if (known)
    return translate(
      state === 'streaming' ? known.activeLabelKey : known.labelKey,
    )
  return upperFirst(name.replaceAll('_', ' '))
}

export function toolGlyph(
  name: string,
  state: PartState,
  outcome: Pick<ToolPart, 'ok' | 'canvasConfirmed'> = {},
): string {
  if (state === 'streaming') return 'animate-spin icon-[lucide--loader-circle]'
  if (outcome.ok === false) return 'icon-[lucide--circle-x]'
  if (isUnconfirmedCanvasWrite(outcome)) return 'icon-[lucide--triangle-alert]'
  return knownTool(name)?.icon ?? 'icon-[lucide--wrench]'
}
