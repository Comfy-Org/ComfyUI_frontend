export const ACCEPTED_IMAGE_TYPES = 'image/png,image/jpeg,image/webp'

export const ACCEPTED_VIDEO_TYPES = 'video/webm,video/mp4'

export function hasFilenameExtension(file: File) {
  return /^\.*[^.].*\.[^.\s/\\]+$/.test(file.name)
}

export function isUploadableVideo(file: File) {
  return file.type.startsWith('video/') && hasFilenameExtension(file)
}

export function isExtensionlessVideo(file: File) {
  return file.type.startsWith('video/') && !hasFilenameExtension(file)
}

export function isUntypedOrVideoWithoutExtension(file: File) {
  return (
    (file.type === '' || file.type.startsWith('video/')) &&
    !hasFilenameExtension(file)
  )
}
