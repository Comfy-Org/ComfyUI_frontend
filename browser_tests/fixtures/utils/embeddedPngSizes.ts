const PNG_SIGNATURE = Buffer.from([
  0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a,
])

export function embeddedPngSizes(bytes: Buffer): string[] {
  const sizes: string[] = []
  for (
    let at = bytes.indexOf(PNG_SIGNATURE);
    at !== -1;
    at = bytes.indexOf(PNG_SIGNATURE, at + PNG_SIGNATURE.length)
  ) {
    sizes.push(`${bytes.readUInt32BE(at + 16)}x${bytes.readUInt32BE(at + 20)}`)
  }
  return sizes
}
