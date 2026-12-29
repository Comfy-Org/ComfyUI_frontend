import type { AutomaticModelReplacement } from '@comfyorg/settings-core/types'

const MAX_REPLACEMENTS = 3

const QUANTIZATION_TAG = new RegExp(
  String.raw`(?<![a-z0-9])(?:` +
    [
      String.raw`(?:nv|mx)?fp\d+(?:[_-]?e\d+m\d+(?:fn)?(?:uz)?)?`,
      String.raw`e\d+m\d+(?:fn)?(?:uz)?`,
      String.raw`bf16`,
      String.raw`f(?:16|32)`,
      String.raw`u?int\d+`,
      String.raw`\d+bit`,
      String.raw`nf4`,
      String.raw`w\d+a\d+`,
      String.raw`a\d+w\d+`,
      String.raw`[it]?q\d+(?:[_-](?:k|\d|xxs|xs|nl|s|m|l))*`,
      String.raw`gptq|awq|bnb|svdq|convrot`,
    ].join('|') +
    String.raw`)(?:[_-]?(?:mixed|scaled|quant(?:ized)?))*(?![a-z0-9])`,
  'gi',
)

interface ModelPath {
  fileName: string
  folder: string
  variantKey: string
  quantization: string
}

function parseModelPath(path: string): ModelPath {
  const parts = path.replace(/\\/g, '/').split('/')
  const fileName = parts.pop() ?? ''
  const dot = fileName.lastIndexOf('.')
  const stem = (dot > 0 ? fileName.slice(0, dot) : fileName).normalize('NFC')
  const extension = dot > 0 ? fileName.slice(dot) : ''
  const stemKey = stem
    .replace(QUANTIZATION_TAG, ' ')
    .split(/[^\p{L}\p{M}\p{N}.]+/u)
    .map((part) => part.replace(/^\.+|\.+$/g, ''))
    .filter(Boolean)
    .join('_')
  return {
    fileName,
    folder: parts.join('/'),
    variantKey: stemKey && stemKey + extension,
    quantization: (stem.match(QUANTIZATION_TAG) ?? []).join(' ').toLowerCase(),
  }
}

function equalsIgnoringCase(a: string, b: string) {
  return a.toLowerCase() === b.toLowerCase()
}

function isSameFolderOrUnfoldered(a: ModelPath, b: ModelPath): boolean {
  return !a.folder || !b.folder || equalsIgnoringCase(a.folder, b.folder)
}

function classifyReplacements(
  missingName: string,
  options: readonly (string | number)[],
) {
  const missing = parseModelPath(missingName)
  const others = [
    ...new Set(
      options.filter(
        (option): option is string =>
          typeof option === 'string' && option !== missingName,
      ),
    ),
  ].map((option) => ({ option, path: parseModelPath(option) }))

  const sameFileAnywhere = others.filter(({ path }) =>
    equalsIgnoringCase(path.fileName, missing.fileName),
  )
  const sameFile = sameFileAnywhere.filter(({ path }) =>
    isSameFolderOrUnfoldered(missing, path),
  )
  const sameModel = missing.variantKey
    ? others.filter(
        ({ path }) =>
          isSameFolderOrUnfoldered(missing, path) &&
          !equalsIgnoringCase(path.fileName, missing.fileName) &&
          equalsIgnoringCase(path.variantKey, missing.variantKey),
      )
    : []
  return { missing, sameFileAnywhere, sameFile, sameModel }
}

function automaticReplacement(
  {
    missing,
    sameFileAnywhere,
    sameFile,
    sameModel,
  }: ReturnType<typeof classifyReplacements>,
  mode: AutomaticModelReplacement,
): string | undefined {
  if (mode !== 'Exact name' && mode !== 'Alternative quantization')
    return undefined
  if (sameFileAnywhere.length) {
    const [only] = sameFile
    return sameFile.length === 1 &&
      only.path.fileName === missing.fileName &&
      (!only.path.folder || !missing.folder)
      ? only.option
      : undefined
  }
  const [alternative] = sameModel
  return mode === 'Alternative quantization' &&
    sameModel.length === 1 &&
    (!alternative.path.folder ||
      !missing.folder ||
      alternative.path.folder === missing.folder) &&
    alternative.path.variantKey === missing.variantKey &&
    alternative.path.quantization !== missing.quantization
    ? alternative.option
    : undefined
}

function hasSameSeparatedPath(a: string, b: string) {
  return a.replaceAll('\\', '/') === b.replaceAll('\\', '/')
}

type ModelOptionResolution =
  | { status: 'listed'; option: string }
  | { status: 'replaced'; option: string }
  | { status: 'missing'; replacements: string[] }

/**
 * How a model value resolves against the listed options: listed (exactly or
 * with other path separators), replaced unasked under `mode`, or missing with
 * the options likely meant, best first.
 */
export function resolveModelOption(
  value: string,
  options: readonly (string | number)[],
  mode: AutomaticModelReplacement,
): ModelOptionResolution {
  const listed = options.includes(value)
    ? value
    : options.find(
        (option): option is string =>
          typeof option === 'string' && hasSameSeparatedPath(option, value),
      )
  if (listed !== undefined) return { status: 'listed', option: listed }
  const classified = classifyReplacements(value, options)
  const replacement = automaticReplacement(classified, mode)
  if (replacement) return { status: 'replaced', option: replacement }
  return {
    status: 'missing',
    replacements: [...classified.sameFile, ...classified.sameModel]
      .map(({ option }) => option)
      .slice(0, MAX_REPLACEMENTS),
  }
}
