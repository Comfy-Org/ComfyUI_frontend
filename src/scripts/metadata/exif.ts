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

export function readExifText(data: Uint8Array): Record<string, string> {
  const directory = readDirectory(data)
  if (!directory) return {}
  const { view, littleEndian, ifdOffset, entryCount } = directory
  const fields = new Map<string, string>()
  const decoder = new TextDecoder()
  let decodedBytes = 0
  for (let i = 0; i < entryCount; i++) {
    const entryOffset = ifdOffset + 2 + i * 12
    if (view.getUint16(entryOffset + 2, littleEndian) !== 2) continue
    const length = view.getUint32(entryOffset + 4, littleEndian)
    const valueOffset =
      length <= 4
        ? entryOffset + 8
        : view.getUint32(entryOffset + 8, littleEndian)
    if (length < 2 || valueOffset + length > data.byteLength) continue

    decodedBytes += length
    if (decodedBytes > data.byteLength) break

    const end = valueOffset + length
    const value = decoder.decode(
      data.subarray(valueOffset, data[end - 1] === 0 ? end - 1 : end),
    )
    const separator = value.indexOf(':')
    if (separator > 0) {
      fields.set(value.slice(0, separator), value.slice(separator + 1))
    }
  }
  return Object.fromEntries(fields)
}
