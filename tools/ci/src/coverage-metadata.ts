import { existsSync, readFileSync } from 'node:fs'

export const COVERAGE_METADATA_FILE = 'coverage-metadata.json'

export interface CoverageMetadata {
  complete: boolean
  sourceSha?: string
}

export function parseCoverageMetadata(
  content: string,
): CoverageMetadata | null {
  let parsed: unknown
  try {
    parsed = JSON.parse(content)
  } catch {
    return null
  }

  if (typeof parsed !== 'object' || parsed === null) return null
  if (!('complete' in parsed) || typeof parsed.complete !== 'boolean') {
    return null
  }

  return {
    complete: parsed.complete,
    sourceSha:
      'sourceSha' in parsed &&
      typeof parsed.sourceSha === 'string' &&
      parsed.sourceSha
        ? parsed.sourceSha
        : undefined,
  }
}

export function readCoverageMetadata(
  filePath: string,
): CoverageMetadata | null {
  if (!existsSync(filePath)) return null
  return parseCoverageMetadata(readFileSync(filePath, 'utf-8'))
}

if (process.argv[1] && import.meta.url === `file://${process.argv[1]}`) {
  const complete = readCoverageMetadata(process.argv[2])?.complete === true
  process.stdout.write(String(complete))
}
