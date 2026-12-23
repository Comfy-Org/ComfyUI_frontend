import { isMediaUploadComboInput } from '@comfyorg/object-info-parser'
import type { ComfyNodeDef, InputSpec } from '@comfyorg/object-info-parser'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { ComfyExtension } from '@/types/comfy'

const createUploadInput = (
  imageInputName: string,
  imageInputOptions: InputSpec,
): InputSpec => [
  'IMAGEUPLOAD',
  {
    ...imageInputOptions[1],
    imageInputName,
  },
]

export const uploadImageExtension: ComfyExtension = {
  name: 'Comfy.UploadImage',
  beforeRegisterNodeDef(_nodeType: typeof LGraphNode, nodeData: ComfyNodeDef) {
    const { input } = nodeData
    const { required } = input ?? {}
    if (!required) return

    const found = Object.entries(required).find(([_, input]) =>
      isMediaUploadComboInput(input),
    )

    if (found) {
      const [inputName, inputSpec] = found
      required.upload = createUploadInput(inputName, inputSpec)
    }
  },
}
