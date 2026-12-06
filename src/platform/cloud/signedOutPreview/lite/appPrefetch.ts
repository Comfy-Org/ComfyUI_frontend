const APP_FILES_ELEMENT_ID = 'lite-app-files'
const APP_FILE = /^\/assets\/[\w.-]+\.(js|css)$/
const IDLE_TIMEOUT_MS = 3_000
export const NO_IDLE_DELAY_MS = 2_000

function listedAppFiles(doc: Document): string[] {
  const text = doc.getElementById(APP_FILES_ELEMENT_ID)?.textContent
  if (!text) return []
  try {
    const files: unknown = JSON.parse(text)
    if (!Array.isArray(files)) return []
    return files.filter(
      (file): file is string => typeof file === 'string' && APP_FILE.test(file)
    )
  } catch {
    return []
  }
}

function savesData(): boolean {
  const connection =
    'connection' in navigator ? navigator.connection : undefined
  return (
    typeof connection === 'object' &&
    connection !== null &&
    'saveData' in connection &&
    connection.saveData === true
  )
}

function whenIdle(run: () => void) {
  if (typeof requestIdleCallback === 'function') {
    requestIdleCallback(run, { timeout: IDLE_TIMEOUT_MS })
    return
  }
  setTimeout(run, NO_IDLE_DELAY_MS)
}

function appFileLink(
  doc: Document,
  file: string,
  prefetches: boolean
): HTMLLinkElement {
  const link = doc.createElement('link')
  const script = file.endsWith('.js')
  link.crossOrigin = 'anonymous'
  if (prefetches) {
    link.as = script ? 'script' : 'style'
    link.rel = 'prefetch'
  } else if (script) {
    link.rel = 'modulepreload'
  } else {
    link.as = 'style'
    link.rel = 'preload'
  }
  link.href = file
  return link
}

export function prefetchApp(doc: Document) {
  if (savesData()) return
  const files = listedAppFiles(doc)
  if (files.length === 0) return
  whenIdle(() => {
    const prefetches = doc.createElement('link').relList.supports('prefetch')
    doc.head.append(...files.map((file) => appFileLink(doc, file, prefetches)))
  })
}
