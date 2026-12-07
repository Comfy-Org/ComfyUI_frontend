import { isUtf8 } from 'node:buffer'
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { extname } from 'node:path'
import { parseArgs } from 'node:util'

import { isMainModule } from '@comfyorg/ci/isMainModule'

const TEXT_EXTENSIONS: ReadonlySet<string> = new Set([
  '.ts',
  '.tsx',
  '.mts',
  '.cts',
  '.js',
  '.jsx',
  '.mjs',
  '.cjs',
  '.vue',
  '.astro',
  '.css',
  '.scss',
  '.json',
  '.jsonc',
  '.md',
  '.yaml',
  '.yml',
  '.html',
  '.mdx',
  '.patch',
  '.py',
  '.sh'
])

const NUL = 0x00

export interface NulByteOffence {
  path: string
  line: number
  offset: number
}

export function isTextPath(path: string): boolean {
  return TEXT_EXTENSIONS.has(extname(path).toLowerCase())
}

export function findNulByte(
  path: string,
  contents: Uint8Array
): NulByteOffence | undefined {
  const offset = contents.indexOf(NUL)
  if (offset === -1) return undefined
  const line =
    contents.subarray(0, offset).filter((byte) => byte === 0x0a).length + 1
  return { path, line, offset }
}

export function formatOffences(offences: readonly NulByteOffence[]): string {
  const rows = offences.map(
    ({ path, line, offset }) =>
      `  ${path}:${line} — byte 0x00 at offset ${offset}`
  )
  return [
    'Raw NUL bytes in source text. Git renders these files as binary, so the diff hides every line:',
    ...rows,
    '',
    "Write the byte as a unicode escape instead, e.g. '\\u0000'."
  ].join('\n')
}

function gitTextPaths(args: readonly string[]): string[] {
  const out = execFileSync('git', [...args, '-z'], {
    encoding: 'latin1',
    maxBuffer: Number.MAX_SAFE_INTEGER,
    stdio: 'pipe'
  })
  return out
    .split('\0')
    .filter(isTextPath)
    .map((path) => {
      const bytes = Buffer.from(path, 'latin1')
      if (!isUtf8(bytes)) {
        const quotedPath = JSON.stringify(path).replace(
          /[\x7f-\xff]/g,
          (byte) => `\\${byte.charCodeAt(0).toString(8).padStart(3, '0')}`
        )
        throw new Error(`Source path is not valid UTF-8: ${quotedPath}`)
      }
      return bytes.toString('utf8')
    })
}

function readStagedBytes(path: string): Uint8Array {
  return execFileSync('git', ['show', `:0:${path}`], {
    maxBuffer: Number.MAX_SAFE_INTEGER,
    stdio: 'pipe'
  })
}

function stagedOffences(): NulByteOffence[] {
  return gitTextPaths([
    'diff',
    '--cached',
    '--name-only',
    '--diff-filter=ACMRT'
  ])
    .map((path) => findNulByte(path, readStagedBytes(path)))
    .filter((offence) => offence !== undefined)
}

function trackedOffences(): NulByteOffence[] {
  return gitTextPaths(['ls-files'])
    .filter((path) => statSync(path, { throwIfNoEntry: false })?.isFile())
    .map((path) => findNulByte(path, readFileSync(path)))
    .filter((offence) => offence !== undefined)
}

if (isMainModule(import.meta.url)) {
  try {
    const { all } = parseArgs({
      options: { all: { type: 'boolean', default: false } }
    }).values
    const offences = all ? trackedOffences() : stagedOffences()
    if (offences.length) {
      process.stderr.write(`${formatOffences(offences)}\n`)
      process.exit(1)
    }
  } catch (error) {
    process.stderr.write(
      `Text-encoding check failed: ${error instanceof Error ? error.message : String(error)}\n`
    )
    process.exit(1)
  }
}
