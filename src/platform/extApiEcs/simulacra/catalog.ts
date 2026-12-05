import { getEcsExtensionRuntime } from '@/platform/extApiEcs/runtime'
import type { EcsExtensionRuntime } from '@/platform/extApiEcs/runtime'
import type { EcsExtensionDefinition } from '@/platform/extApiEcs/types'

import { audioRegionEcsExtension } from './audioRegionSimulacrum'
import { crystoolsEcsExtension } from './crystoolsSimulacrum'
import { customScriptsEcsExtension } from './customScriptsSimulacrum'
import { easyUseEcsExtension } from './easyUseSimulacrum'
import { efficiencyNodesEcsExtension } from './efficiencyNodesSimulacrum'
import { impactPackEcsExtension } from './impactPackSimulacrum'
import { kjNodesEcsExtension } from './kjNodesSimulacrum'
import { layerStyleEcsExtension } from './layerStyleSimulacrum'
import { loraManagerEcsExtension } from './loraManagerSimulacrum'
import { promptTravelEcsExtension } from './promptTravelSimulacrum'
import { rgthreeEcsExtension } from './rgthreeSimulacrum'
import { samPointsEcsExtension } from './samPointsSimulacrum'
import { useEverywhereEcsExtension } from './useEverywhereSimulacrum'
import { vhsEcsExtension } from './vhsSimulacrum'

export type EcsSimulacrumCategory =
  | 'flagship'
  | 'prompt'
  | 'workspace'
  | 'topology'
  | 'media'
  | 'audio-color'

export interface EcsSimulacrumEntry {
  readonly id: string
  readonly label: string
  readonly sourcePack: string
  readonly category: EcsSimulacrumCategory
  readonly summary: string
  readonly capabilities: readonly string[]
  readonly widgetTypes: readonly string[]
  readonly definition: EcsExtensionDefinition
}

export const ECS_SIMULACRUM_PACKS: readonly EcsSimulacrumEntry[] = [
  {
    id: loraManagerEcsExtension.id,
    label: 'LoRA Manager',
    sourcePack: 'ComfyUI-Lora-Manager',
    category: 'flagship',
    summary:
      'LORA_STACK widget renderer, <lora: completions via Models resource, Ctrl+Shift+L text command, slot decorations, and AppChrome sidebar tab.',
    capabilities: [
      'systems.present',
      'completions',
      'keybindings',
      'widgetRenderers',
      'setAppChrome',
      'commands'
    ],
    widgetTypes: ['LORA_STACK'],
    definition: loraManagerEcsExtension
  },
  {
    id: kjNodesEcsExtension.id,
    label: 'KJNodes',
    sourcePack: 'ComfyUI-KJNodes',
    category: 'flagship',
    summary:
      'SmartSwitch dynamic trailing slot growth/pruning on local edits, interactive SVG SPLINE_COORDS renderer with coalesced actions, and row alignment command.',
    capabilities: [
      'systems.load',
      'systems.edit',
      'systems.present',
      'components',
      'actions',
      'widgetRenderers',
      'commands'
    ],
    widgetTypes: ['SPLINE_COORDS'],
    definition: kjNodesEcsExtension
  },
  {
    id: rgthreeEcsExtension.id,
    label: 'rgthree-comfy',
    sourcePack: 'rgthree-comfy',
    category: 'flagship',
    summary:
      'Persisted RgthreeState component, bypass/mute commands and menus, header badges, double-click note inspector, self-loop connection veto, and JSON drop handler.',
    capabilities: [
      'components',
      'systems.present',
      'commands',
      'doubleClickHandlers',
      'connectionValidators',
      'dropHandlers'
    ],
    widgetTypes: [],
    definition: rgthreeEcsExtension
  },
  {
    id: vhsEcsExtension.id,
    label: 'VideoHelperSuite',
    sourcePack: 'ComfyUI-VideoHelperSuite',
    category: 'flagship',
    summary:
      'VHS_VideoCombine typed NodeSpec conditional crf/loop_count presentation with linked-crf guard, fitHeight, legacy vhs_kv migration + cleanup, and .vhs.json importer.',
    capabilities: [
      'defineNodeSpec',
      'components',
      'systems.load',
      'systems.present',
      'observers',
      'importHandlers',
      'widgetRenderers'
    ],
    widgetTypes: ['VHS_VIDEO_INFO'],
    definition: vhsEcsExtension
  },
  {
    id: customScriptsEcsExtension.id,
    label: 'Custom Scripts',
    sourcePack: 'ComfyUI-Custom-Scripts',
    category: 'prompt',
    summary:
      'Ctrl+ArrowUp/Down attention weight keybindings backed by a typed setting, Danbooru & embedding: completions, and template-stage %date:/%node: prompt transforms.',
    capabilities: [
      'settings',
      'systems.present',
      'keybindings',
      'completions',
      'promptTransforms'
    ],
    widgetTypes: [],
    definition: customScriptsEcsExtension
  },
  {
    id: impactPackEcsExtension.id,
    label: 'Impact Pack',
    sourcePack: 'ComfyUI-Impact-Pack',
    category: 'prompt',
    summary:
      '__wildcard__ completions and expand-stage prompt transform, SEGS connection validator & slot color, detailer double-click dialog, and conditional fixed seed UI.',
    capabilities: [
      'systems.present',
      'observers',
      'doubleClickHandlers',
      'connectionValidators',
      'completions',
      'promptTransforms'
    ],
    widgetTypes: [],
    definition: impactPackEcsExtension
  },
  {
    id: crystoolsEcsExtension.id,
    label: 'Crystools',
    sourcePack: 'ComfyUI-Crystools',
    category: 'workspace',
    summary:
      'AppChrome top-bar telemetry badges driven by QueueStatus, slow-node threshold setting, per-node execution resource badges, and CRYSTOOLS_IMAGE_COMPARE slider.',
    capabilities: [
      'components',
      'settings',
      'commands',
      'systems.present',
      'setAppChrome',
      'observers',
      'widgetRenderers'
    ],
    widgetTypes: ['CRYSTOOLS_IMAGE_COMPARE'],
    definition: crystoolsEcsExtension
  },
  {
    id: easyUseEcsExtension.id,
    label: 'Easy-Use',
    sourcePack: 'ComfyUI-Easy-Use',
    category: 'workspace',
    summary:
      'Ephemeral ExecCtx node timing badges with zero dirty/undo side effects, visibility toggle setting that clears badges, and atomic group bypass menu.',
    capabilities: [
      'components',
      'settings',
      'systems.present',
      'observers',
      'menus'
    ],
    widgetTypes: [],
    definition: easyUseEcsExtension
  },
  {
    id: efficiencyNodesEcsExtension.id,
    label: 'Efficiency Nodes',
    sourcePack: 'efficiency-nodes-comfyui',
    category: 'topology',
    summary:
      'KSampler (Efficient) conditional preview_scale/tile_size and hideOutputImages presentation, EFF_XY_PLOT_MATRIX renderer, companion attachedWidget, and quick-spawn command.',
    capabilities: [
      'components',
      'commands',
      'systems.present',
      'observers',
      'widgetRenderers',
      'attachedWidgets'
    ],
    widgetTypes: ['EFF_XY_PLOT_MATRIX'],
    definition: efficiencyNodesEcsExtension
  },
  {
    id: useEverywhereEcsExtension.id,
    label: 'Use Everywhere',
    sourcePack: 'cg-use-everywhere',
    category: 'topology',
    summary:
      'Persisted ue:broadcastRule with legacy migration, dashed broadcast slot decorations, expand-stage virtual broadcast prompt resolution, and group connection guard.',
    capabilities: [
      'components',
      'systems.present',
      'connectionValidators',
      'promptTransforms',
      'menus'
    ],
    widgetTypes: [],
    definition: useEverywhereEcsExtension
  },
  {
    id: samPointsEcsExtension.id,
    label: 'SAM Point Editor',
    sourcePack: 'ComfyUI-SAM2',
    category: 'media',
    summary:
      'SAM_POINTS interactive pointer-capture SVG editor dispatching coalesced sam:setPoints actions, minSize + hideOutputImages node UI, and positive/negative point badges.',
    capabilities: [
      'actions',
      'systems.present',
      'observers',
      'menus',
      'widgetRenderers'
    ],
    widgetTypes: ['SAM_POINTS'],
    definition: samPointsEcsExtension
  },
  {
    id: promptTravelEcsExtension.id,
    label: 'Prompt Travel Schedule',
    sourcePack: 'ComfyUI_FizzNodes',
    category: 'media',
    summary:
      'FIZZ_PROMPT_SCHEDULE editor, expand-stage {a|b|c} and keyframe schedule expansion with abortPrompt on malformed syntax, and companion schedule preview attachedWidget.',
    capabilities: [
      'components',
      'systems.present',
      'promptTransforms',
      'widgetRenderers',
      'attachedWidgets'
    ],
    widgetTypes: ['FIZZ_PROMPT_SCHEDULE'],
    definition: promptTravelEcsExtension
  },
  {
    id: audioRegionEcsExtension.id,
    label: 'Audio Region Trim',
    sourcePack: 'TTS-Audio-Suite',
    category: 'audio-color',
    summary:
      'AUDIO_REGION interactive waveform trim widget dispatching coalesced audioRegion:setRegion actions, minSize + hideOutputImages UI, duration badge, and audio drop handler.',
    capabilities: [
      'components',
      'actions',
      'systems.present',
      'observers',
      'dropHandlers',
      'widgetRenderers'
    ],
    widgetTypes: ['AUDIO_REGION'],
    definition: audioRegionEcsExtension
  },
  {
    id: layerStyleEcsExtension.id,
    label: 'LayerStyle & A1111 Import',
    sourcePack: 'ComfyUI_LayerStyle',
    category: 'audio-color',
    summary:
      'LAYERSTYLE_COLOR_GRADE widget, minSize [300, 400] node UI, widget presentation normalizers for stale blend modes/grades, LUT/preset file drop, and A1111 prompt importer.',
    capabilities: [
      'systems.present',
      'dropHandlers',
      'importHandlers',
      'widgetRenderers'
    ],
    widgetTypes: ['LAYERSTYLE_COLOR_GRADE'],
    definition: layerStyleEcsExtension
  }
]

const PACK_BY_ID = new Map<string, EcsSimulacrumEntry>(
  ECS_SIMULACRUM_PACKS.map((entry) => [entry.id, entry])
)

/** Looks up an ECS simulacrum catalog entry by pack ID. */
export function getEcsSimulacrumEntry(
  id: string
): EcsSimulacrumEntry | undefined {
  return PACK_BY_ID.get(id)
}

/** Registers a cataloged ECS simulacrum pack if not already active. */
export function enableEcsSimulacrum(
  id: string,
  runtime: EcsExtensionRuntime = getEcsExtensionRuntime()
): boolean {
  const entry = PACK_BY_ID.get(id)
  if (!entry) return false
  if (!runtime.registries.hasPack(entry.id)) {
    runtime.registerExtension(entry.definition)
  }
  return true
}

/** Unregisters an ECS simulacrum pack from the given runtime. */
export function disableEcsSimulacrum(
  id: string,
  runtime: EcsExtensionRuntime = getEcsExtensionRuntime()
): boolean {
  return runtime.unregisterExtension(id)
}

/** Toggles an ECS simulacrum pack; returns `true` if now active, `false` otherwise. */
export function toggleEcsSimulacrum(
  id: string,
  runtime: EcsExtensionRuntime = getEcsExtensionRuntime()
): boolean {
  if (runtime.registries.hasPack(id)) {
    disableEcsSimulacrum(id, runtime)
    return false
  }
  return enableEcsSimulacrum(id, runtime)
}

/** Enables all 14 cataloged ECS simulacrum packs in deterministic order. */
export function enableAllEcsSimulacra(
  runtime: EcsExtensionRuntime = getEcsExtensionRuntime()
): readonly string[] {
  const enabled: string[] = []
  for (const entry of ECS_SIMULACRUM_PACKS) {
    if (enableEcsSimulacrum(entry.id, runtime)) {
      enabled.push(entry.id)
    }
  }
  return enabled
}

/** Disables all active cataloged ECS simulacrum packs. */
export function disableAllEcsSimulacra(
  runtime: EcsExtensionRuntime = getEcsExtensionRuntime()
): readonly string[] {
  const disabled: string[] = []
  for (const entry of ECS_SIMULACRUM_PACKS) {
    if (disableEcsSimulacrum(entry.id, runtime)) {
      disabled.push(entry.id)
    }
  }
  return disabled
}
