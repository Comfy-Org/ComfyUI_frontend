/** Accepted MIME types for the image upload file picker. */
export const ACCEPTED_IMAGE_TYPES =
  'image/png,image/jpeg,image/webp,image/jxl,.jxl'

/** Accepted MIME types for the video upload file picker. */
export const ACCEPTED_VIDEO_TYPES = 'video/webm,video/mp4'

export function isJxlFile(file: File) {
  return (
    file.type === 'image/jxl' ||
    ((!file.type || file.type === 'application/octet-stream') &&
      /\.jxl$/i.test(file.name))
  )
}

export function hasFilenameExtension(file: File) {
  return /^\.*[^.].*\.[^.\s/\\]+$/.test(file.name)
}

export function isUploadableVideo(file: File) {
  return file.type.startsWith('video/') && hasFilenameExtension(file)
}

export function isExtensionlessVideo(file: File) {
  return file.type.startsWith('video/') && !hasFilenameExtension(file)
}

/** Extensionless file on a video-only route, where the browser may report no MIME type. */
export function isUntypedOrVideoWithoutExtension(file: File) {
  return (
    (file.type === '' || file.type.startsWith('video/')) &&
    !hasFilenameExtension(file)
  )
}
