import { IncompleteMetadataScan, readExifText } from '@/scripts/metadata/exif'

const JXL_SIGNATURE = [0, 0, 0, 12, 0x4a, 0x58, 0x4c, 0x20, 13, 10, 0x87, 10]
const EXIF_BOX_TYPE = 0x45786966
const BROB_BOX_TYPE = 0x62726f62
const METADATA_BOX_TYPES = new Set([EXIF_BOX_TYPE, BROB_BOX_TYPE])
const MAX_BOXES = 1024
const MAX_EXIF_BYTES = 64 * 1024 * 1024

export class JxlReadError extends Error {
  constructor(cause: unknown) {
    super('Could not read JPEG XL file', { cause })
  }
}

async function readSlice(file: File, start: number, end: number) {
  try {
    return new DataView(await file.slice(start, end).arrayBuffer())
  } catch (cause) {
    return new JxlReadError(cause)
  }
}

async function readBoxHeader(file: File, start: number) {
  const header = await readSlice(file, start, start + 8)
  if (header instanceof JxlReadError) return header
  const shortSize = header.getUint32(0)
  let headerSize = 8
  let size = shortSize || file.size - start
  if (shortSize === 1) {
    headerSize = 16
    if (file.size - start < headerSize) return
    const extendedSize = await readSlice(file, start + 8, start + headerSize)
    if (extendedSize instanceof JxlReadError) return extendedSize
    size = Number(extendedSize.getBigUint64(0))
  }
  if (
    !Number.isSafeInteger(size) ||
    size < headerSize ||
    size > file.size - start
  )
    return

  return {
    type: header.getUint32(4),
    payload: start + headerSize,
    end: start + size,
  }
}

async function readTiff(
  file: File,
  payload: number,
  end: number,
  remaining: number,
) {
  if (end - payload < 12) return
  const offset = await readSlice(file, payload, payload + 4)
  if (offset instanceof JxlReadError) return offset
  const start = payload + 4 + offset.getUint32(0)
  const length = end - start
  if (length < 8) return
  if (length > remaining) return new IncompleteMetadataScan('limit')
  return readSlice(file, start, end)
}

function extractWorkflow(tiff: DataView) {
  const { fields, incomplete } = readExifText(new Uint8Array(tiff.buffer))
  if (incomplete) return new IncompleteMetadataScan('limit')
  const workflow = fields.workflow || fields.Workflow
  const prompt = fields.prompt || fields.Prompt
  if (workflow || prompt) return { workflow, prompt }
}

function hasJxlSignature(signature: DataView) {
  return (
    signature.byteLength === JXL_SIGNATURE.length &&
    JXL_SIGNATURE.every((byte, index) => byte === signature.getUint8(index))
  )
}

async function checkCompressedExif(file: File, start: number, end: number) {
  // A brob payload starts with the original box type, outside the Brotli stream.
  if (end - start < 4) return
  const type = await readSlice(file, start, start + 4)
  if (type instanceof JxlReadError) return type
  if (type.getUint32(0) === EXIF_BOX_TYPE)
    return new IncompleteMetadataScan('compressedExif')
}

async function readExifBox(
  file: File,
  box: { type: number; payload: number; end: number },
  remaining: number,
) {
  if (box.type === BROB_BOX_TYPE) {
    const metadata = await checkCompressedExif(file, box.payload, box.end)
    return { bytesRead: 0, metadata }
  }
  const tiff = await readTiff(file, box.payload, box.end, remaining)
  if (!(tiff instanceof DataView)) return { bytesRead: 0, metadata: tiff }
  return { bytesRead: tiff.byteLength, metadata: extractWorkflow(tiff) }
}

export async function getFromJxlFile(file: File) {
  const signature = await readSlice(file, 0, JXL_SIGNATURE.length)
  if (signature instanceof JxlReadError) return signature
  if (!hasJxlSignature(signature)) return

  let start = JXL_SIGNATURE.length
  let skippedExif: IncompleteMetadataScan | undefined
  let remainingExifBytes = MAX_EXIF_BYTES
  for (let i = 0; i < MAX_BOXES && start + 8 <= file.size; i++) {
    const box = await readBoxHeader(file, start)
    if (box instanceof JxlReadError || !box) return box ?? skippedExif
    start = box.end
    if (!METADATA_BOX_TYPES.has(box.type)) continue

    const { bytesRead, metadata } = await readExifBox(
      file,
      box,
      remainingExifBytes,
    )
    remainingExifBytes -= bytesRead
    if (metadata instanceof IncompleteMetadataScan) {
      skippedExif = metadata
      continue
    }
    if (metadata) return metadata
  }
  if (start + 8 <= file.size) return new IncompleteMetadataScan('limit')
  return skippedExif
}
