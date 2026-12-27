import type { ComfyNodeDef } from '@comfyorg/object-info-parser'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { useApp } from '@/scripts/appInstance'
import type { ComfyExtension } from '@/types/comfy'
import { applyTextReplacements } from '@/utils/searchAndReplace'

const saveNodeTypes = new Set([
  'SaveImage',
  'SaveImageAdvanced',
  'SaveSVGNode',
  'SaveVideo',
  'SaveAnimatedWEBP',
  'SaveWEBM',
  'SaveAudio',
  'SaveAudioMP3',
  'SaveAudioOpus',
  'SaveAudioAdvanced',
  'SaveGLB',
  'Save3DAdvanced',
  'SaveGaussianSplat',
  'SavePointCloud',
  'SaveAnimatedPNG',
  'CLIPSave',
  'VAESave',
  'ModelSave',
  'LoraSave',
  'SaveLatent',
])

// Use widget values and dates in output filenames

export const saveImageExtraOutputExtension: ComfyExtension = {
  name: 'Comfy.SaveImageExtraOutput',
  async beforeRegisterNodeDef(
    nodeType: typeof LGraphNode,
    nodeData: ComfyNodeDef,
  ) {
    if (saveNodeTypes.has(nodeData.name)) {
      const onNodeCreated = nodeType.prototype.onNodeCreated
      // When the SaveImage node is created we want to override the serialization of the output name widget to run our S&R
      nodeType.prototype.onNodeCreated = function () {
        const r = onNodeCreated?.call(this)

        const widget = this.widgets?.find((w) => w.name === 'filename_prefix')
        if (!widget) return r
        widget.serializeValue = () => {
          const rootGraph =
            this.graph?.rootGraph ?? useApp().rootGraphOrUndefined
          return rootGraph && typeof widget.value === 'string'
            ? applyTextReplacements(rootGraph, widget.value)
            : widget.value
        }

        return r
      }
    } else {
      // When any other node is created add a property to alias the node
      const onNodeCreated = nodeType.prototype.onNodeCreated
      nodeType.prototype.onNodeCreated = function () {
        const r = onNodeCreated?.call(this)

        if (!('Node name for S&R' in this.properties)) {
          this.addProperty('Node name for S&R', this.constructor.type, 'string')
        }

        return r
      }
    }
  },
}
