import type { ResultItem } from '@comfyorg/api-client/executionTypes'
import type { ResultItemType } from '@comfyorg/api-client/resultItemTypeSchema'

const IMPLICIT_ASSET_ROOT = 'input'
const ANNOTATION_SUFFIX = /\s*\[(input|output|temp)\]\s*$/i

const hasAnnotation = (filepath: string): boolean =>
  ANNOTATION_SUFFIX.test(filepath)

const createAnnotation = (
  filepath: string,
  rootFolder = IMPLICIT_ASSET_ROOT,
): string =>
  !hasAnnotation(filepath) && rootFolder !== IMPLICIT_ASSET_ROOT
    ? ` [${rootFolder}]`
    : ''

const createPath = (filename: string, subfolder = ''): string =>
  subfolder ? `${subfolder}/${filename}` : filename

type AnnotatedPathOptions = {
  rootFolder?: ResultItemType
  subfolder?: string
}

export function parseAnnotatedPath<Fallback extends string = 'input'>(
  filepath: string,
  fallbackRoot?: Fallback,
): { filepath: string; rootFolder: ResultItemType | Fallback }
export function parseAnnotatedPath(
  filepath: string,
  fallbackRoot: string = IMPLICIT_ASSET_ROOT,
): { filepath: string; rootFolder: string } {
  const match = ANNOTATION_SUFFIX.exec(filepath)
  if (!match) return { filepath, rootFolder: fallbackRoot }

  const annotation = match[1].toLowerCase()
  return {
    filepath: filepath.slice(0, match.index),
    rootFolder:
      annotation === 'output' || annotation === 'temp'
        ? annotation
        : IMPLICIT_ASSET_ROOT,
  }
}

/** Creates annotated filepath in format used by folder_paths.py */
export function createAnnotatedPath(item: ResultItem): string
export function createAnnotatedPath(
  item: string,
  options?: AnnotatedPathOptions,
): string
export function createAnnotatedPath(
  item: string | ResultItem,
  options: AnnotatedPathOptions = {},
): string {
  const { rootFolder = IMPLICIT_ASSET_ROOT, subfolder } = options
  if (typeof item === 'string')
    return `${createPath(item, subfolder)}${createAnnotation(item, rootFolder)}`
  const filename = item.filename ?? ''
  return `${createPath(filename, item.subfolder)}${createAnnotation(
    filename,
    item.type,
  )}`
}
