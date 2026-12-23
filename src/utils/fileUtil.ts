export function readFileAsArrayBuffer(
  file: File,
  maxBytes?: number,
): Promise<ArrayBuffer | null> {
  return new Promise<ArrayBuffer | null>((resolve) => {
    const reader = new FileReader()
    reader.onload = () => {
      resolve(reader.result instanceof ArrayBuffer ? reader.result : null)
    }
    reader.onerror = () => resolve(null)
    reader.onabort = () => resolve(null)
    const blob = maxBytes === undefined ? file : file.slice(0, maxBytes)
    reader.readAsArrayBuffer(blob)
  })
}
