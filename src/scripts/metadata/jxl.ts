import { readExifText } from '@/scripts/metadata/exif'

const JXL_SIGNATURE = [0, 0, 0, 12, 0x4a, 0x58, 0x4c, 0x20, 13, 10, 0x87, 10]
const EXIF_BOX_TYPE = 0x45786966
const MAX_BOXES = 1024
const MAX_EXIF_BYTES = 64 * 1024 * 1024

async function readExifBox(file: File, start: number, end: number) {
  if (end - start < 12) return
  const offset = new DataView(await file.slice(start, start + 4).arrayBuffer())
  const tiffStart = start + 4 + offset.getUint32(0)
  const tiffLength = end - tiffStart
  if (tiffLength < 8 || tiffLength > MAX_EXIF_BYTES) return

  const tiff = await file.slice(tiffStart, end).arrayBuffer()
  const fields = readExifText(new Uint8Array(tiff))
  const workflow = fields.workflow || fields.Workflow
  const prompt = fields.prompt || fields.Prompt
  if (workflow || prompt) return { workflow, prompt }
}

async function readBoxHeader(file: File, start: number) {
  const header = new DataView(await file.slice(start, start + 16).arrayBuffer())
  const shortSize = header.getUint32(0)
  const headerSize = shortSize === 1 ? 16 : 8
  if (header.byteLength < headerSize) return
  const size =
    shortSize === 1
      ? Number(header.getBigUint64(8))
      : shortSize || file.size - start
  if (
    !Number.isSafeInteger(size) ||
    size < headerSize ||
    size > file.size - start
  )
    return

  return {
    type: header.getUint32(4),
    payload: start + headerSize,
    end: start + size
  }
}

export async function getFromJxlFile(file: File) {
  const signature = new Uint8Array(
    await file.slice(0, JXL_SIGNATURE.length).arrayBuffer()
  )
  if (!JXL_SIGNATURE.every((byte, index) => byte === signature[index])) return

  let start = JXL_SIGNATURE.length
  for (let i = 0; i < MAX_BOXES && start + 8 <= file.size; i++) {
    const box = await readBoxHeader(file, start)
    if (!box) return
    if (box.type === EXIF_BOX_TYPE) {
      const metadata = await readExifBox(file, box.payload, box.end)
      if (metadata) return metadata
    }
    start = box.end
  }
}
