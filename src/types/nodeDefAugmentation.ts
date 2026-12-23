import type { ComboInputOptions, InputSpec } from '@comfyorg/object-info-parser'

interface ImageUploadComboOptions extends ComboInputOptions {
  imageInputName: string
}

export function isImageUploadInput(
  inputData: InputSpec,
): inputData is [string, ImageUploadComboOptions] {
  const options = inputData[1]
  return (
    options !== undefined &&
    typeof options === 'object' &&
    'imageInputName' in options &&
    typeof options.imageInputName === 'string'
  )
}
