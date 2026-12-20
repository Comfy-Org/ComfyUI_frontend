const IMAGE_WORKFLOW_FORMATS = {
  extensions: ['.png', '.webp', '.svg', '.avif'],
  mimeTypes: ['image/png', 'image/webp', 'image/svg+xml', 'image/avif'],
}

const AUDIO_WORKFLOW_FORMATS = {
  extensions: ['.mp3', '.ogg', '.flac'],
  mimeTypes: ['audio/mpeg', 'audio/ogg', 'audio/flac', 'audio/x-flac'],
}

const VIDEO_WORKFLOW_FORMATS = {
  extensions: ['.mp4', '.mov', '.m4v', '.webm', '.mkv'],
  mimeTypes: [
    'video/mp4',
    'video/quicktime',
    'video/x-m4v',
    'video/webm',
    'video/x-matroska',
    'video/matroska',
  ],
}

const MODEL_WORKFLOW_FORMATS = {
  extensions: ['.glb'],
  mimeTypes: ['model/gltf-binary'],
}

const DATA_WORKFLOW_FORMATS = {
  extensions: ['.json', '.latent', '.safetensors'],
  mimeTypes: ['application/json'],
}

const ALL_WORKFLOW_FORMATS = {
  extensions: [
    ...IMAGE_WORKFLOW_FORMATS.extensions,
    ...AUDIO_WORKFLOW_FORMATS.extensions,
    ...VIDEO_WORKFLOW_FORMATS.extensions,
    ...MODEL_WORKFLOW_FORMATS.extensions,
    ...DATA_WORKFLOW_FORMATS.extensions,
  ],
  mimeTypes: [
    ...IMAGE_WORKFLOW_FORMATS.mimeTypes,
    ...AUDIO_WORKFLOW_FORMATS.mimeTypes,
    ...VIDEO_WORKFLOW_FORMATS.mimeTypes,
    ...MODEL_WORKFLOW_FORMATS.mimeTypes,
    ...DATA_WORKFLOW_FORMATS.mimeTypes,
  ],
}

export const WORKFLOW_ACCEPT_STRING = [
  ...ALL_WORKFLOW_FORMATS.extensions,
  ...ALL_WORKFLOW_FORMATS.mimeTypes,
].join(',')
