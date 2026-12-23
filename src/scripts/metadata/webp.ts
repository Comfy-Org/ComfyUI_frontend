import { readExifText } from '@/scripts/metadata/exif'

export function getFromWebpFile(file: File) {
  return file
    .arrayBuffer()
    .then((buffer): Record<string, string> => {
      const webp = new Uint8Array(buffer)
      const dataView = new DataView(webp.buffer)

      if (
        dataView.getUint32(0) !== 0x52494646 ||
        dataView.getUint32(8) !== 0x57454250
      ) {
        console.error('Not a valid WEBP file')
        return {}
      }

      let offset = 12
      while (offset < webp.length) {
        const chunk_length = dataView.getUint32(offset + 4, true)
        const chunk_type = String.fromCharCode(
          ...webp.slice(offset, offset + 4),
        )
        if (chunk_type === 'EXIF') {
          let exifOffset = offset + 8
          let exifLength = chunk_length
          if (
            String.fromCharCode(...webp.slice(exifOffset, exifOffset + 6)) ==
            'Exif\0\0'
          ) {
            exifOffset += 6
            exifLength -= 6
          }
          return readExifText(
            webp.subarray(exifOffset, exifOffset + exifLength),
          ).fields
        }

        offset += 8 + chunk_length + (chunk_length % 2)
      }

      return {}
    })
    .catch((): Record<string, string> => ({}))
}
