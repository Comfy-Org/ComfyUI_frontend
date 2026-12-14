/** Accepted MIME types for the image upload file picker. */
export const ACCEPTED_IMAGE_TYPES = 'image/png,image/jpeg,image/webp'

/** Accepted MIME types for the video upload file picker. */
export const ACCEPTED_VIDEO_TYPES = 'video/webm,video/mp4'

export function hasFilenameExtension(file: Pick<File, 'name'>) {
  return /^\.*[^.].*\.[^.\s/\\]+$/.test(file.name)
}

export function isUploadableVideo(file: Pick<File, 'name' | 'type'>) {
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
