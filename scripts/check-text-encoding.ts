/**
 * Fails a commit that stages a source file containing a raw NUL byte, which
 * makes git classify the file as binary and hide it from the diff.
 */
import { execFileSync } from 'node:child_process'
import { readFileSync, statSync } from 'node:fs'
import { extname } from 'node:path'
import { parseArgs } from 'node:util'

import { isMainModule } from '@comfyorg/ci/isMainModule'

/** Extensions that must hold reviewable text. */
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

/**
 * Git's default pathname quoting turns a non-ASCII name into
 * `"review-\303\251.ts"`, and C-quotes a name containing a newline. The
 * trailing quote costs either its extension, so every path listing is
 * NUL-delimited.
 */
function gitTextPaths(args: readonly string[]): string[] {
  const out = execFileSync('git', [...args, '-z'], {
    encoding: 'utf8',
    stdio: 'pipe'
  })
  return out.split('\0').filter(Boolean).filter(isTextPath)
}

/** The bytes a commit would record for a staged path. */
function readStagedBytes(path: string): Uint8Array {
  return execFileSync('git', ['show', `:0:${path}`], {
    maxBuffer: Number.MAX_SAFE_INTEGER,
    stdio: 'pipe'
  })
}

/** Judges what the commit will record: a staged NUL with an unstaged fix still counts. */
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

/** CI needs this mode: nothing is staged there, so staged mode would pass vacuously. */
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
    // A check that could not scan must not look like one that found nothing.
    process.stderr.write(
      `Text-encoding check failed: ${error instanceof Error ? error.message : String(error)}\n`
    )
    process.exit(1)
  }
}
