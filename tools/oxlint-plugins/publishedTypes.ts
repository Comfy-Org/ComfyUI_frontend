import { readFileSync } from 'node:fs'
import path from 'node:path'

import { once } from 'es-toolkit'
import ts from 'typescript'

const repoRoot = path.resolve(import.meta.dirname, '../..')

const TYPES_ENTRY = path.join(repoRoot, 'src/types/index.ts')
const TYPES_TSCONFIG = path.join(repoRoot, 'tsconfig.types.json')

const BUILD_OUTPUT_SEGMENT = /^(?:node_modules|dist|dist-types)$/

const AMBIENT_DECLARATION = /^\s*declare\s+(?:global\b|module\s+['"])/m

export type PublishedTypeScope = 'exports' | 'ambient'

function isRepoSource(fileName: string): boolean {
  const segments = path.relative(repoRoot, fileName).split(path.sep)
  return (
    segments[0] !== '..' &&
    !segments.some((segment) => BUILD_OUTPUT_SEGMENT.test(segment))
  )
}

function failToReadTypesConfig(diagnostic: ts.Diagnostic): never {
  throw new Error(
    `Cannot read ${TYPES_TSCONFIG}: ${ts.flattenDiagnosticMessageText(diagnostic.messageText, '\n')}`,
  )
}

const publishedTypeScopes = once(
  (): ReadonlyMap<string, PublishedTypeScope> => {
    const config = ts.getParsedCommandLineOfConfigFile(
      TYPES_TSCONFIG,
      {},
      { ...ts.sys, onUnRecoverableConfigFileDiagnostic: failToReadTypesConfig },
    )
    if (!config) throw new Error(`Cannot read ${TYPES_TSCONFIG}`)
    const importClosure = ts
      .createProgram({ rootNames: [TYPES_ENTRY], options: config.options })
      .getSourceFiles()
      .map((sourceFile) => path.resolve(sourceFile.fileName))
      .filter(isRepoSource)
    const ambientFiles = config.fileNames
      .map((fileName) => path.resolve(fileName))
      .filter(
        (fileName) =>
          isRepoSource(fileName) &&
          AMBIENT_DECLARATION.test(readFileSync(fileName, 'utf8')),
      )
    return new Map<string, PublishedTypeScope>([
      ...ambientFiles.map((fileName) => [fileName, 'ambient'] as const),
      ...importClosure.map((fileName) => [fileName, 'exports'] as const),
    ])
  },
)

export function publishedTypeScope(
  filename: string,
): PublishedTypeScope | undefined {
  return publishedTypeScopes().get(path.resolve(repoRoot, filename))
}
