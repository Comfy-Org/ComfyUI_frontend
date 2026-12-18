import { abortPrompt } from '@/platform/extApi/promptPipeline'
import { t } from '@/platform/extApi/schema'
import {
  defineCommand,
  defineComponent,
  defineNodeSpec,
  defineSetting,
  defineStorage
} from '@/platform/extApi/tokens'
import { STABLE } from '@/platform/extApi/types'
import type { Comfy } from '@/platform/extApi/types'
import type { NodeApiRuntime } from '@/platform/nodeApi/runtime'
import {
  batch,
  linkEdits,
  nodeEdits,
  slotEdits,
  widgetEdits
} from '@/platform/nodeApi/shared/edits'
import {
  groupReads,
  nodeReads,
  slotReads,
  widgetReads
} from '@/platform/nodeApi/shared/reads'
import { nodeForEach } from '@/platform/nodeApi/shared/nodeForEach'
import { versionMembers } from '@/platform/nodeApi/versionMembers'

import { FEATURES, VERSION } from './features'

/** Builds the frozen `comfy` that `/comfy/api/v4.js` exports, over the one runtime. */
export function createApi(
  runtime: Pick<NodeApiRuntime, 'registerPack' | 'isInteracting'>
): Comfy {
  return Object.freeze({
    STABLE,
    ...versionMembers(VERSION, FEATURES),
    registerPack: runtime.registerPack,
    isInteracting: runtime.isInteracting,
    t,
    defineSetting,
    defineCommand,
    defineStorage,
    defineNodeSpec,
    defineComponent,
    abortPrompt,
    documents: Object.freeze({}),
    nodes: Object.freeze({ ...nodeReads, ...nodeEdits, forEach: nodeForEach }),
    widgets: Object.freeze({ ...widgetReads, ...widgetEdits }),
    slots: Object.freeze({ ...slotReads, ...slotEdits }),
    links: linkEdits,
    groups: groupReads,
    batch
  })
}
