import type {
  ExtensionRuntime,
  PackActivationResult
} from '@/platform/extApi/runtime'
import type { ExtensionActivate } from '@/platform/extApi/types'

import { activateKjNodesSimulacrum } from './kjNodesSimulacrum'
import { activateLoraManagerSimulacrum } from './loraManagerSimulacrum'
import { activateAudioRegionSimulacrum } from './prototypes/audioRegionSimulacrum'
import { activateCrystoolsSimulacrum } from './prototypes/crystoolsSimulacrum'
import { activateCustomScriptsSimulacrum } from './prototypes/customScriptsSimulacrum'
import { activateEasyUseSimulacrum } from './prototypes/easyUseSimulacrum'
import { activateEfficiencyNodesSimulacrum } from './prototypes/efficiencyNodesSimulacrum'
import { activateImpactPackSimulacrum } from './prototypes/impactPackSimulacrum'
import { activateLayerStyleSimulacrum } from './prototypes/layerStyleSimulacrum'
import { activatePromptTravelSimulacrum } from './prototypes/promptTravelSimulacrum'
import { activateSamPointsSimulacrum } from './prototypes/samPointsSimulacrum'
import { activateUseEverywhereSimulacrum } from './prototypes/useEverywhereSimulacrum'
import { activateRgthreeSimulacrum } from './rgthreeSimulacrum'
import { activateVhsSimulacrum } from './vhsSimulacrum'

export type SimulacrumCategory =
  | 'flagship'
  | 'prompt'
  | 'workspace'
  | 'topology'
  | 'media'
  | 'audio-color'

export interface SimulacrumPackEntry {
  readonly id: string
  readonly label: string
  readonly sourcePack: string
  readonly category: SimulacrumCategory
  readonly summary: string
  readonly capabilities: readonly string[]
  readonly widgetTypes: readonly string[]
  readonly activate: ExtensionActivate
}

export const SIMULACRUM_PACKS: readonly SimulacrumPackEntry[] = [
  {
    id: 'simulacra/lora-manager',
    label: 'LoRA Manager',
    sourcePack: 'ComfyUI-Lora-Manager',
    category: 'flagship',
    summary:
      'LORA_STACK custom DOM widget, <lora: prompt autocomplete, asset metadata cards, sidebar tab, and topbar badge.',
    capabilities: [
      'widgets.defineType',
      'editors.registerCompletionProvider',
      'assets.registerMetadataProvider',
      'ui.addSidebarTab',
      'ui.addTopBarBadge'
    ],
    widgetTypes: ['LORA_STACK'],
    activate: activateLoraManagerSimulacrum
  },
  {
    id: 'simulacra/kjnodes',
    label: 'KJNodes',
    sourcePack: 'ComfyUI-KJNodes',
    category: 'flagship',
    summary:
      'Interactive SVG SPLINE_COORDS widget, horizontal alignment via doc.edit(), and node tint + status overlay.',
    capabilities: [
      'widgets.defineType',
      'menus.addAction',
      'doc.edit',
      'nodes.setStatus'
    ],
    widgetTypes: ['SPLINE_COORDS'],
    activate: activateKjNodesSimulacrum
  },
  {
    id: 'simulacra/rgthree',
    label: 'rgthree-comfy',
    sourcePack: 'rgthree-comfy',
    category: 'flagship',
    summary:
      'Target-node queue action, bypass toggle with persisted component, self-loop connection veto, and JSON drop handler.',
    capabilities: [
      'components.define',
      'menus.addAction',
      'queue.run',
      'rules.registerConnectionRule',
      'rules.registerNodeDropHandler'
    ],
    widgetTypes: [],
    activate: activateRgthreeSimulacrum
  },
  {
    id: 'simulacra/vhs',
    label: 'VideoHelperSuite',
    sourcePack: 'ComfyUI-VideoHelperSuite',
    category: 'flagship',
    summary:
      'VHS_VIDEO_INFO telemetry widget, legacy useKVState migration component, .vhs.json importer, and frame progress overlay.',
    capabilities: [
      'widgets.defineType',
      'components.define',
      'documents.registerImporter',
      'nodes.setProgress'
    ],
    widgetTypes: ['VHS_VIDEO_INFO'],
    activate: activateVhsSimulacrum
  },
  {
    id: 'simulacra/custom-scripts',
    label: 'Custom Scripts',
    sourcePack: 'ComfyUI-Custom-Scripts',
    category: 'prompt',
    summary:
      'Danbooru & embedding: autocomplete, PYSSSSS_PRESET_TEXT widget, live bottom-panel Image Feed, and Snap Selected to Grid.',
    capabilities: [
      'editors.registerCompletionProvider',
      'widgets.defineType',
      'ui.addBottomPanel',
      'doc.edit'
    ],
    widgetTypes: ['PYSSSSS_PRESET_TEXT'],
    activate: activateCustomScriptsSimulacrum
  },
  {
    id: 'simulacra/impact-pack',
    label: 'Impact Pack',
    sourcePack: 'ComfyUI-Impact-Pack',
    category: 'prompt',
    summary:
      '__wildcard__ autocomplete, non-serialized IMPACT_WILDCARD_PICKER widget, defs.refresh() command, and SEGS detector overlays.',
    capabilities: [
      'editors.registerCompletionProvider',
      'widgets.defineType',
      'defs.refresh',
      'nodes.setProgress'
    ],
    widgetTypes: ['IMPACT_WILDCARD_PICKER'],
    activate: activateImpactPackSimulacrum
  },
  {
    id: 'simulacra/crystools',
    label: 'Crystools',
    sourcePack: 'ComfyUI-Crystools',
    category: 'workspace',
    summary:
      'Live top-bar telemetry badge via backend.on(), CRYSTOOLS_IMAGE_COMPARE split-slider widget, and node execution timing overlays.',
    capabilities: [
      'ui.addTopBarBadge',
      'backend.on',
      'widgets.defineType',
      'queue.onNodeExecuted'
    ],
    widgetTypes: ['CRYSTOOLS_IMAGE_COMPARE'],
    activate: activateCrystoolsSimulacrum
  },
  {
    id: 'simulacra/easy-use',
    label: 'Easy-Use',
    sourcePack: 'ComfyUI-Easy-Use',
    category: 'workspace',
    summary:
      'Nodes & Groups Map sidebar tab with centerOn(), Free VRAM action bar button, and atomic group bypass toggle.',
    capabilities: [
      'ui.addSidebarTab',
      'ui.addActionBarButton',
      'menus.addAction',
      'doc.edit'
    ],
    widgetTypes: [],
    activate: activateEasyUseSimulacrum
  },
  {
    id: 'simulacra/efficiency-nodes',
    label: 'Efficiency Nodes',
    sourcePack: 'efficiency-nodes-comfyui',
    category: 'topology',
    summary:
      'Interactive EFF_XY_PLOT_MATRIX sweep grid widget and atomic Quick-Spawn Loader + KSampler via tx.addNode() + tx.connect().',
    capabilities: [
      'widgets.defineType',
      'doc.edit',
      'menus.addAction',
      'queue.onNodeExecuted'
    ],
    widgetTypes: ['EFF_XY_PLOT_MATRIX'],
    activate: activateEfficiencyNodesSimulacrum
  },
  {
    id: 'simulacra/use-everywhere',
    label: 'Use Everywhere (Declarative)',
    sourcePack: 'cg-use-everywhere',
    category: 'topology',
    summary:
      'Non-egregious declarative slice: persisted ue.broadcastRule with V1 migration, live match-count overlay, and explicit link materialization.',
    capabilities: [
      'components.define',
      'doc.edit',
      'defs.isTypeCompatible',
      'nodes.setStatus'
    ],
    widgetTypes: [],
    activate: activateUseEverywhereSimulacrum
  },
  {
    id: 'simulacra/sam-points',
    label: 'SAM Point Editor',
    sourcePack: 'ComfyUI-SAM2',
    category: 'media',
    summary:
      'SAM_POINT_EDITOR interactive positive/negative click canvas widget plus expanded modal point editor via ui.openDialog().',
    capabilities: [
      'widgets.defineType',
      'ui.openDialog',
      'doc.edit',
      'nodes.setStatus'
    ],
    widgetTypes: ['SAM_POINT_EDITOR'],
    activate: activateSamPointsSimulacrum
  },
  {
    id: 'simulacra/prompt-travel',
    label: 'Prompt Travel Schedule',
    sourcePack: 'ComfyUI_FizzNodes',
    category: 'media',
    summary:
      'FIZZ_PROMPT_SCHEDULE frame-keyframe schedule table widget with Step Keyframes status & progress overlays.',
    capabilities: [
      'widgets.defineType',
      'menus.addAction',
      'nodes.setStatus',
      'nodes.setProgress'
    ],
    widgetTypes: ['FIZZ_PROMPT_SCHEDULE'],
    activate: activatePromptTravelSimulacrum
  },
  {
    id: 'simulacra/audio-region',
    label: 'Audio Region Trim',
    sourcePack: 'TTS-Audio-Suite',
    category: 'audio-color',
    summary:
      'AUDIO_REGION_TRIM interactive SVG waveform & start/end trim widget plus audio file drop handler.',
    capabilities: [
      'widgets.defineType',
      'rules.registerNodeDropHandler',
      'components.define',
      'nodes.setStatus'
    ],
    widgetTypes: ['AUDIO_REGION_TRIM'],
    activate: activateAudioRegionSimulacrum
  },
  {
    id: 'simulacra/layer-style',
    label: 'LayerStyle & A1111 Import',
    sourcePack: 'ComfyUI_LayerStyle',
    category: 'audio-color',
    summary:
      'LAYERSTYLE_COLOR_GRADE live exposure/contrast/saturation/tint widget plus .a1111.txt generation-params workflow importer.',
    capabilities: ['widgets.defineType', 'documents.registerImporter'],
    widgetTypes: ['LAYERSTYLE_COLOR_GRADE'],
    activate: activateLayerStyleSimulacrum
  }
]

/** Activates a named simulacrum pack inside the given extension runtime. */
export async function activateSimulacrumPack(
  runtime: ExtensionRuntime,
  packId: string
): Promise<PackActivationResult | undefined> {
  const entry = SIMULACRUM_PACKS.find((pack) => pack.id === packId)
  if (!entry) return undefined
  return runtime.activatePack(entry.id, entry.activate, {
    version: '0.1.0-simulacrum'
  })
}

/** Deactivates a named simulacrum pack, aborting its signal and cleaning up all registrations. */
export function deactivateSimulacrumPack(
  runtime: ExtensionRuntime,
  packId: string
): boolean {
  return runtime.deactivatePack(packId)
}
