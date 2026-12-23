export class IncompleteMetadataScan {
  constructor(readonly reason: 'limit' | 'compressedExif') {}
}

function readDirectory(data: Uint8Array) {
  if (data.byteLength < 8) return

  const view = new DataView(data.buffer, data.byteOffset, data.byteLength)
  const byteOrder = view.getUint16(0)
  if (byteOrder !== 0x4949 && byteOrder !== 0x4d4d) return
  const littleEndian = byteOrder === 0x4949
  if (view.getUint16(2, littleEndian) !== 42) return

  const ifdOffset = view.getUint32(4, littleEndian)
  if (ifdOffset < 8 || ifdOffset + 2 > data.byteLength) return
  const entryCount = view.getUint16(ifdOffset, littleEndian)
  if (ifdOffset + 2 + 12 * entryCount > data.byteLength) return

  return { view, littleEndian, ifdOffset, entryCount }
}

function readTextRange(
  view: DataView,
  entryOffset: number,
  littleEndian: boolean,
) {
  if (view.getUint16(entryOffset + 2, littleEndian) !== 2) return
  const length = view.getUint32(entryOffset + 4, littleEndian)
  const valueOffset =
    length <= 4
      ? entryOffset + 8
      : view.getUint32(entryOffset + 8, littleEndian)
  if (length < 2 || valueOffset + length > view.byteLength) return

  return { valueOffset, length }
}

function decodeField(
  decoder: TextDecoder,
  bytes: Uint8Array,
): [string, string] | null {
  const value = decoder.decode(
    bytes.at(-1) === 0 ? bytes.subarray(0, -1) : bytes,
  )
  const separator = value.indexOf(':')
  return separator > 0
    ? [value.slice(0, separator), value.slice(separator + 1)]
    : null
}

export function readExifText(
  data: Uint8Array,
  maxDecodedBytes = data.byteLength,
): {
  fields: Record<string, string>
  incomplete: boolean
} {
  const directory = readDirectory(data)
  if (!directory) return { fields: {}, incomplete: false }
  const { view, littleEndian, ifdOffset, entryCount } = directory
  const fields = new Map<string, string>()
  const decoder = new TextDecoder()
  const decoded = new Map<string, [string, string] | null>()
  let decodedBytes = 0
  for (let i = 0; i < entryCount; i++) {
    const entryOffset = ifdOffset + 2 + i * 12
    const textRange = readTextRange(view, entryOffset, littleEndian)
    if (!textRange) continue
    const { valueOffset, length } = textRange

    // TIFF tags may share storage. Reuse parsed fields in directory order.
    const range = `${valueOffset}:${length}`
    let field = decoded.get(range)
    if (field === undefined) {
      decodedBytes += length
      if (decodedBytes > maxDecodedBytes)
        return { fields: Object.fromEntries(fields), incomplete: true }

      field = decodeField(
        decoder,
        data.subarray(valueOffset, valueOffset + length),
      )
      decoded.set(range, field)
    }
    if (field) fields.set(...field)
  }
  return { fields: Object.fromEntries(fields), incomplete: false }
}
