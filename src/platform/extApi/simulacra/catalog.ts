import type {
  ExtensionRuntime,
  PackActivationResult
} from '@/platform/extApi/runtime'
import type { ExtensionActivate } from '@/platform/extApi/types'

import { activateKjNodesSimulacrum } from './kjNodesSimulacrum'
import { activateLoraManagerSimulacrum } from './loraManagerSimulacrum'
import { activateRgthreeSimulacrum } from './rgthreeSimulacrum'
import { activateVhsSimulacrum } from './vhsSimulacrum'

export interface SimulacrumPackEntry {
  readonly id: string
  readonly label: string
  readonly sourcePack: string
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
    summary:
      'Interactive SVG SPLINE_COORDS widget, horizontal alignment moveNodes batch, and node tint + status overlay.',
    capabilities: [
      'widgets.defineType',
      'menus.addAction',
      'doc.dispatch',
      'nodes.setStatus'
    ],
    widgetTypes: ['SPLINE_COORDS'],
    activate: activateKjNodesSimulacrum
  },
  {
    id: 'simulacra/rgthree',
    label: 'rgthree-comfy',
    sourcePack: 'rgthree-comfy',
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
