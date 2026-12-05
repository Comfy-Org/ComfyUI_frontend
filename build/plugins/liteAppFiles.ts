import path from 'path'
import type { Plugin } from 'vite'
import { normalizePath } from 'vite'

const APP_FILE = /^assets\/[\w.-]+\.(js|css)$/

const APP_FILES_ELEMENT_ID = 'lite-app-files'

interface BundleChunk {
  type: 'chunk'
  fileName: string
  isEntry: boolean
  facadeModuleId: string | null
  moduleIds: readonly string[]
  imports: readonly string[]
  dynamicImports: readonly string[]
  viteMetadata?: { importedCss: ReadonlySet<string> }
}

interface BundleAsset {
  type: 'asset'
  fileName: string
}

type Bundle = Readonly<Record<string, BundleChunk | BundleAsset>>

interface LiteAppFilesOptions {
  root: string
  entry: string
  page: string
  startupModules: readonly string[]
  lazyModules: readonly string[]
}

function isChunk(output: BundleChunk | BundleAsset): output is BundleChunk {
  return output.type === 'chunk'
}

export function appFiles(
  bundle: Bundle,
  entry: string,
  startupModules: readonly string[],
  lazyModules: readonly string[]
): string[] {
  const chunks = Object.values(bundle).filter(isChunk)
  const byFileName = new Map(chunks.map((chunk) => [chunk.fileName, chunk]))
  const entryChunk = chunks.find(
    (chunk) => chunk.isEntry && chunk.facadeModuleId === entry
  )
  if (!entryChunk) throw new Error(`No entry chunk for ${entry}`)
  const chunkHolding = (id: string) => {
    const chunk = chunks.find((candidate) => candidate.moduleIds.includes(id))
    if (!chunk) throw new Error(`No chunk holds ${id}`)
    return chunk
  }
  const startupChunks = startupModules.map(chunkHolding)
  const lazyChunks = lazyModules.map(chunkHolding)

  const files = new Set<string>()
  const visited = new Set<string>()
  const visit = (chunk: BundleChunk) => {
    if (visited.has(chunk.fileName)) return
    visited.add(chunk.fileName)
    files.add(chunk.fileName)
    chunk.viteMetadata?.importedCss.forEach((css) => files.add(css))
    for (const fileName of chunk.imports) {
      const imported = byFileName.get(fileName)
      if (imported) visit(imported)
    }
  }
  visit(entryChunk)
  startupChunks.forEach((chunk) => {
    visit(chunk)
    for (const fileName of chunk.dynamicImports) {
      const imported = byFileName.get(fileName)
      if (imported) visit(imported)
    }
  })
  lazyChunks.forEach(visit)
  return [...files].filter((file) => APP_FILE.test(file))
}

export function liteAppFiles(options: LiteAppFilesOptions): Plugin {
  const resolveId = (file: string) =>
    normalizePath(path.resolve(options.root, file))
  const entry = resolveId(options.entry)
  const page = resolveId(options.page)
  const startupModules = options.startupModules.map(resolveId)
  const lazyModules = options.lazyModules.map(resolveId)
  let base = '/'
  return {
    name: 'comfy:lite-app-files',
    apply: 'build',
    configResolved(config) {
      base = config.base
    },
    transformIndexHtml: {
      order: 'post',
      handler(_html, ctx) {
        if (!ctx.bundle || normalizePath(ctx.filename) !== page) return
        const files = appFiles(
          ctx.bundle,
          entry,
          startupModules,
          lazyModules
        )
        return [
          {
            tag: 'script',
            attrs: { type: 'application/json', id: APP_FILES_ELEMENT_ID },
            children: JSON.stringify(files.map((file) => `${base}${file}`)),
            injectTo: 'head'
          }
        ]
      }
    }
  }
}
