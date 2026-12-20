import {
  getMediaTypeFromFilename,
  isHdrImageFilename,
} from '@comfyorg/shared-frontend-utils/formatUtil'

export function detectNodeTypeFromFilename(filename: string): {
  nodeType: 'LoadImage' | 'LoadVideo' | 'LoadAudio' | null
  widgetName: 'image' | 'file' | 'audio' | null
} {
  if (isHdrImageFilename(filename)) {
    return { nodeType: 'LoadImage', widgetName: 'image' }
  }
  const mediaType = getMediaTypeFromFilename(filename)

  switch (mediaType) {
    case 'image':
      return { nodeType: 'LoadImage', widgetName: 'image' }
    case 'video':
      return { nodeType: 'LoadVideo', widgetName: 'file' }
    case 'audio':
      return { nodeType: 'LoadAudio', widgetName: 'audio' }
    default:
      return { nodeType: null, widgetName: null }
  }
}
