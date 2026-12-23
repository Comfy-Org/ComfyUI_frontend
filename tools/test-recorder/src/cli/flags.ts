export interface ParsedArgs {
  positional: string[]
  flags: Record<string, string | undefined>
}

export function parseFlags(
  args: string[],
  flagsTakingValue: readonly string[] = [],
  booleanFlagsTakingValue: readonly string[] = [],
): ParsedArgs {
  const takesValue = new Set(flagsTakingValue)
  const takesBooleanValue = new Set(booleanFlagsTakingValue)
  const positional: string[] = []
  const flags: Record<string, string | undefined> = {}

  for (let i = 0; i < args.length; i++) {
    const arg = args[i]
    if (!arg.startsWith('--')) {
      positional.push(arg)
      continue
    }

    const body = arg.slice(2)
    const eq = body.indexOf('=')
    if (eq !== -1) {
      flags[body.slice(0, eq)] = body.slice(eq + 1)
      continue
    }

    const next = args.at(i + 1)
    if (
      (takesValue.has(body) && next !== undefined && !next.startsWith('--')) ||
      (takesBooleanValue.has(body) && (next === 'true' || next === 'false'))
    ) {
      flags[body] = next
      i++
    } else {
      flags[body] = takesBooleanValue.has(body) ? 'true' : ''
    }
  }

  return { positional, flags }
}

export function parseTags(value: string | undefined): string[] | undefined {
  const tags = value
    ?.split(',')
    .map((tag) => tag.trim())
    .filter(Boolean)
  return tags && tags.length > 0 ? tags : undefined
}

export function isFlagOn(
  value: string | undefined,
  flagName = 'flag',
): boolean {
  if (value === undefined || value === 'false') return false
  if (value === 'true') return true
  throw new Error(
    `Invalid --${flagName} value "${value}". Use --${flagName}, --${flagName}=true, or --${flagName}=false.`,
  )
}
