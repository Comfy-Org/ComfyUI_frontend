import path from 'path'

import type { Plugin } from 'vite'

interface ShimResult {
  code: string
  exports: string[]
}

const SKIP_WARNING_FILES = new Set(['scripts/app', 'scripts/api'])

const DEPRECATED_FILES = [
  'scripts/ui',
  'extensions/core/groupNode',
  'extensions/core/nodeTemplates',
] as const

function getWarningMessage(
  fileKey: string,
  shimFileName: string,
): string | null {
  if (SKIP_WARNING_FILES.has(fileKey)) {
    return null
  }

  const isDeprecated = DEPRECATED_FILES.some((deprecatedPath) =>
    fileKey.startsWith(deprecatedPath),
  )

  if (isDeprecated) {
    return `[ComfyUI Deprecated] Importing from "${shimFileName}" is deprecated and will be removed in v1.34.`
  }

  return `[ComfyUI Notice] "${shimFileName}" is an internal module, not part of the public API. Future updates may break this import.`
}

function getLegacyRelativePath(id: string): string | null {
  if (!id.endsWith('.ts')) return null

  const relativePath = path
    .relative(path.join(process.cwd(), 'src'), id)
    .replace(/\\/g, '/')

  if (relativePath.startsWith('..')) return null

  const isLegacyFile =
    relativePath.startsWith('extensions/core/') ||
    relativePath.startsWith('scripts/')

  return isLegacyFile ? relativePath : null
}

function transformExports(code: string, id: string): ShimResult {
  const moduleName = getModuleName(id)
  const exports: string[] = []
  let newCode = code

  const regex =
    /export\s+(const|let|var|function|class|async function)\s+([a-zA-Z$_][a-zA-Z\d$_]*)(\s|\()/g
  let match

  while ((match = regex.exec(code)) !== null) {
    const name = match[2]
    if (exports.length == 0) {
      newCode += `\nwindow.comfyAPI = window.comfyAPI || {};`
      newCode += `\nwindow.comfyAPI.${moduleName} = window.comfyAPI.${moduleName} || {};`
    }
    newCode += `\nwindow.comfyAPI.${moduleName}.${name} = ${name};`
    exports.push(
      `export const ${name} = window.comfyAPI.${moduleName}.${name};\n`,
    )
  }

  return {
    code: newCode,
    exports,
  }
}

function getModuleName(id: string): string {
  const parts = id.replace(/\\/g, '/').split('/')
  const fileName = parts[parts.length - 1]
  return fileName.replace(/\.\w+$/, '')
}

export function comfyAPIPlugin(isDev: boolean) {
  return {
    name: 'comfy-api-plugin',
    apply: 'build',
    transform(code: string, id: string) {
      if (isDev) return null

      const relativePath = getLegacyRelativePath(id)
      if (relativePath) {
        const result = transformExports(code, id)

        if (result.exports.length > 0) {
          const shimFileName = relativePath.replace(/\.ts$/, '.js')

          let shimContent = `// Shim for ${relativePath}\n`

          const fileKey = relativePath.replace(/\.ts$/, '')
          const warningMessage = getWarningMessage(fileKey, shimFileName)

          if (warningMessage) {
            shimContent += `console.warn('${warningMessage}');\n`
          }

          shimContent += result.exports.join('')

          this.emitFile({
            type: 'asset',
            fileName: shimFileName,
            source: shimContent,
          })
        }

        return {
          code: result.code,
          map: null,
        }
      }
    },
  } satisfies Plugin
}
