import type { ExtensionRuntime } from '@/platform/extApi/runtime'
import { activateSimulacrum } from '@/platform/extApi/simulacra/activate'
import type { SimulacrumActivate } from '@/platform/extApi/simulacra/activate'

import { activateBenCorpusHardeningHybrid } from './hybrid/benCorpusHardeningHybrid'
import {
  activateCloudChromeHybrid,
  activateDynamicPromptsHybrid,
  activateEditAttentionHybrid,
  activateGroupOptionsHybrid,
  activateImageCompositorHybrid,
  activatePreviewAnyHybrid,
  activateSaveImageTemplatesHybrid
} from './hybrid/coreExtensionsHybrid'
import { activateSmartSwitchHybrid } from './hybrid/smartSwitchHybrid'
import { activateTimingStatusHybrid } from './hybrid/timingStatusHybrid'
import { activateVideoExportHybrid } from './hybrid/videoExportHybrid'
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
  | 'hybrid'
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
  readonly activate: SimulacrumActivate
}

export const SIMULACRUM_PACKS: readonly SimulacrumPackEntry[] = [
  {
    id: 'simulacra/lora-manager',
    label: 'LoRA Manager',
    sourcePack: 'ComfyUI-Lora-Manager',
    category: 'flagship',
    summary:
      'LORA_STACK custom DOM widget, <lora: autocomplete, Ctrl+Shift+L text command, asset metadata cards, custom slot color, and sidebar tab.',
    capabilities: [
      'widgets.defineType',
      'present.forAllNodes',
      'editors.registerTextCommand',
      'defs.setTypeColor',
      'assets.registerMetadataProvider'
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
      'Interactive SVG SPLINE_COORDS widget, defineComponent + defineCommand alignment via doc.edit(), and node tint overlay.',
    capabilities: [
      'widgets.defineType',
      'defineComponent',
      'defineCommand',
      'defs.setTypeColor'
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
      'Target-node queue action, bypass toggle with defineComponent, double-click note inspector, self-loop veto, and JSON drop handler.',
    capabilities: [
      'defineComponent',
      'rules.onNodeDoubleClick',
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
      'VHS_VIDEO_INFO widget, VHS_VideoCombine NodeSpec codec visibility rule, legacy kvState component, .vhs.json importer, and an ephemeral clip-count status.',
    capabilities: [
      'widgets.defineType',
      'defineNodeSpec',
      'present.forNode',
      'defineComponent',
      'documents.registerImporter'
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
      'Danbooru & embedding: autocomplete, typed defineSetting + defineStorage presets, PYSSSSS_PRESET_TEXT widget, an image feed, and Snap to Grid.',
    capabilities: [
      'defineSetting',
      'defineStorage',
      'editors.registerCompletionProvider',
      'ui.addBottomPanel'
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
      '__wildcard__ autocomplete + staged prompt expansion transform, IMPACT_WILDCARD_PICKER widget, SEGS slot color, defs.refresh(), and an ephemeral SEGS status.',
    capabilities: [
      'queue.registerPromptTransform',
      'editors.registerCompletionProvider',
      'defs.setTypeColor',
      'defs.refresh'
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
      'Live top-bar telemetry badge with defineSetting, CRYSTOOLS_IMAGE_COMPARE split-slider, and onNodeExecuting/onNodeExecuted timing statuses.',
    capabilities: [
      'defineSetting',
      'queue.onNodeExecuting',
      'backend.on',
      'widgets.defineType'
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
      'Nodes & Groups Map sidebar tab with centerOn(), PIPE_LINE slot color, defineCommand Free VRAM action, and atomic group bypass toggle.',
    capabilities: [
      'defineCommand',
      'defs.setTypeColor',
      'ui.addSidebarTab',
      'ui.addActionBarButton',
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
      'EFF_XY_PLOT_MATRIX sweep grid, KSampler (Efficient) NodeSpec preview toggle, XY slot color, Quick-Spawn atomic edit, and an ephemeral readout status.',
    capabilities: [
      'defineNodeSpec',
      'present.forNode',
      'defs.setTypeColor',
      'widgets.defineType'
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
      'Non-egregious declarative slice: schema-backed defineComponent ue.broadcastRule, onLocalCommit refresh, and explicit link materialization.',
    capabilities: [
      'defineComponent',
      'documents.onLocalCommit',
      'doc.edit',
      'defs.isTypeCompatible'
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
      'SAM_POINT_EDITOR interactive click canvas with pointer/wheel isolation, double-click expanded dialog, and atomic edits.',
    capabilities: [
      'widgets.defineType',
      'rules.onNodeDoubleClick',
      'ui.openDialog',
      'doc.edit'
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
      'FIZZ_PROMPT_SCHEDULE table widget, template prompt transform, double-click keyframe stepping, and progress overlays.',
    capabilities: [
      'widgets.defineType',
      'queue.registerPromptTransform',
      'rules.onNodeDoubleClick'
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
      'AUDIO_REGION_TRIM waveform & trim widget, schema-backed defineComponent source metadata, and audio file drop handler.',
    capabilities: [
      'widgets.defineType',
      'defineComponent',
      'rules.registerNodeDropHandler'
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
      'LAYERSTYLE_COLOR_GRADE widget with pre-commit widget normalizer, custom slot color, and .a1111.txt generation-params workflow importer.',
    capabilities: [
      'widgets.defineType',
      'rules.registerWidgetNormalizer',
      'documents.registerImporter'
    ],
    widgetTypes: ['LAYERSTYLE_COLOR_GRADE'],
    activate: activateLayerStyleSimulacrum
  },
  {
    id: 'simulacra/hybrid-smart-switch',
    label: 'SmartSwitch (Hybrid H)',
    sourcePack: 'Proposal H · Op 1',
    category: 'hybrid',
    summary:
      'Dynamic input_N slot growth/pruning via onLocalCommit (ignores undo/redo/remote/load with 4-pass cap).',
    capabilities: [
      'documents.onLocalCommit',
      'tx.node.addInput',
      'tx.node.removeInput'
    ],
    widgetTypes: [],
    activate: activateSmartSwitchHybrid
  },
  {
    id: 'simulacra/hybrid-video-export',
    label: 'VideoExport NodeSpec (Hybrid H)',
    sourcePack: 'Proposal H · Ops 2 & 8',
    category: 'hybrid',
    summary:
      'Typed Python V3 NodeSpec presentation rule with monotone visibility lattice, typed setting/component tokens, and custom slot color.',
    capabilities: [
      'present.forNode',
      'defineNodeSpec',
      'defineSetting',
      'defs.setTypeColor'
    ],
    widgetTypes: [],
    activate: activateVideoExportHybrid
  },
  {
    id: 'simulacra/hybrid-timing-status',
    label: 'Timing Status',
    sourcePack: 'Proposal H · Op 5',
    category: 'hybrid',
    summary:
      'Live per-node execution timing shown as a node status via the ephemeral present writer.',
    capabilities: ['queue.onNodeExecuting', 'queue.onNodeExecuted'],
    widgetTypes: [],
    activate: activateTimingStatusHybrid
  },
  {
    id: 'simulacra/hybrid-core-bundle',
    label: 'Core Extensions Bundle (Hybrid H)',
    sourcePack: 'Proposal H · Ops 9-17',
    category: 'hybrid',
    summary:
      'Internal core archetypes on Proposal H: dynamicPrompts, groupOptions, editAttention (Ctrl+ArrowUp), saveTemplates, imageCompositor, previewAny, cloudChrome.',
    capabilities: [
      'queue.registerPromptTransform',
      'editors.registerTextCommand',
      'widgets.attachToNodeTypes',
      'present.appChrome'
    ],
    widgetTypes: [],
    async activate(ctx, migration) {
      await activateDynamicPromptsHybrid(ctx, migration)
      await activateGroupOptionsHybrid(ctx, migration)
      await activateEditAttentionHybrid(ctx, migration)
      await activateSaveImageTemplatesHybrid(ctx, migration)
      await activateImageCompositorHybrid(ctx, migration)
      await activatePreviewAnyHybrid(ctx, migration)
      await activateCloudChromeHybrid(ctx, migration)
    }
  },
  {
    id: 'simulacra/hybrid-ben-hardening',
    label: 'Corpus Hardening (Hybrid H)',
    sourcePack: 'Proposal H · Ben Audit',
    category: 'hybrid',
    summary:
      'Single-undo pre-commit widget normalizer, node double-click, protected custom type color, and @deprecated virtual bridge.',
    capabilities: [
      'rules.registerWidgetNormalizer',
      'rules.onNodeDoubleClick',
      'v4_migration.registerLegacyVirtualResolver'
    ],
    widgetTypes: [],
    activate: activateBenCorpusHardeningHybrid
  }
]

/** Activates a named simulacrum pack inside the given extension runtime; false when no simulacrum has that id. */
export async function activateSimulacrumPack(
  runtime: ExtensionRuntime,
  packId: string
): Promise<boolean> {
  const entry = SIMULACRUM_PACKS.find((pack) => pack.id === packId)
  if (!entry) return false
  await activateSimulacrum(
    runtime,
    entry.id,
    entry.activate,
    '0.1.0-simulacrum'
  )
  return true
}

/** Deactivates a named simulacrum pack, aborting its signal and cleaning up all registrations. */
export function deactivateSimulacrumPack(
  runtime: ExtensionRuntime,
  packId: string
): boolean {
  return runtime.deactivatePack(packId)
}
