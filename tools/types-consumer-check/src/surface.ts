import ts from 'typescript'

const LINE = /^([^:?]+)(\??): (.*)$/

interface Member {
  readonly owner: string
  readonly name: string
  readonly optional: boolean
  readonly type: string
}

function parsed(line: string): Member | undefined {
  const match = LINE.exec(line)
  if (!match) return undefined
  const [, key, optional, type] = match
  const dot = key.indexOf('.')
  return {
    owner: key.slice(0, dot),
    name: key.slice(dot + 1),
    optional: optional === '?',
    type
  }
}

function keyOf({ owner, name }: Member): string {
  return `${owner}.${name}`
}

function membersOf(lines: readonly string[]): Map<string, Member> {
  return new Map(
    lines.flatMap((line) => {
      const member = parsed(line)
      return member ? [[keyOf(member), member] as const] : []
    })
  )
}

/**
 * What changed from `baseline` to `current`, one message per member. A member may be added only if it is optional and
 * `features` names it, or if it belongs to an interface the baseline never names.
 */
export function surfaceChanges(
  baseline: readonly string[],
  current: readonly string[],
  features: ReadonlySet<string>
): string[] {
  const before = membersOf(baseline)
  const after = membersOf(current)
  const named = baseline.join('\n')
  function known(owner: string) {
    return new RegExp(`\\b${owner}\\b`).test(named)
  }
  const removed = [...before.keys()]
    .filter((key) => !after.has(key))
    .map((key) => `removed ${key}`)
  const changed = [...after]
    .filter(([key, member]) => {
      const was = before.get(key)
      return (
        was && (was.optional !== member.optional || was.type !== member.type)
      )
    })
    .map(([key]) => `changed ${key}`)
  const added = [...after]
    .filter(
      ([key, member]) =>
        !before.has(key) &&
        known(member.owner) &&
        !(member.optional && features.has(member.name))
    )
    .map(([key]) => `added ${key} without making it optional and listing it`)
  return [...removed, ...changed, ...added]
}

function featuresEntries(
  declaration: ts.VariableDeclaration
): readonly ts.Expression[] {
  const map = declaration.initializer
  if (
    !ts.isIdentifier(declaration.name) ||
    declaration.name.text !== 'FEATURES' ||
    !map ||
    !ts.isNewExpression(map)
  )
    return []
  const entries = map.arguments?.[0]
  return entries && ts.isArrayLiteralExpression(entries) ? entries.elements : []
}

function entryName(entry: ts.Expression): string[] {
  if (!ts.isArrayLiteralExpression(entry)) return []
  return entry.elements
    .slice(0, 1)
    .filter(ts.isStringLiteralLike)
    .map((name) => name.text)
}

/** The names `source` gives as the first element of each entry in `new Map([...])` assigned to `FEATURES`. */
export function featureNames(source: ts.SourceFile): Set<string> {
  return new Set(
    source.statements
      .filter(ts.isVariableStatement)
      .flatMap((statement) => statement.declarationList.declarations)
      .flatMap(featuresEntries)
      .flatMap(entryName)
  )
}

function isReference(type: ts.Type): type is ts.TypeReference {
  return 'target' in type
}

function reachable(
  checker: ts.TypeChecker,
  type: ts.Type,
  inBundle: (symbol: ts.Symbol) => boolean,
  visited: Set<ts.Type> = new Set()
): ts.Symbol[] {
  if (visited.has(type)) return []
  visited.add(type)
  const symbol = type.aliasSymbol ?? type.getSymbol()
  if (symbol && inBundle(symbol) && symbol.flags & ts.SymbolFlags.Interface)
    return [symbol]
  const parts = [
    ...(type.isUnionOrIntersection() ? type.types : []),
    ...(isReference(type) ? checker.getTypeArguments(type) : []),
    ...(type.aliasTypeArguments ?? []),
    ...type
      .getCallSignatures()
      .flatMap((signature) => [
        signature.getReturnType(),
        ...signature.parameters.map((parameter) =>
          checker.getTypeOfSymbol(parameter)
        )
      ]),
    ...(symbol && !inBundle(symbol)
      ? []
      : checker
          .getPropertiesOfType(type)
          .map((property) => checker.getTypeOfSymbol(property)))
  ]
  return parts.flatMap((part) => reachable(checker, part, inBundle, visited))
}

/** One line per member of every interface `root` reaches in `bundle`: `<Interface>.<member>[?]: <type>`, sorted. */
export function surfaceOf(
  checker: ts.TypeChecker,
  root: ts.Type,
  rootName: string,
  bundle: string
): string[] {
  function inBundle(symbol: ts.Symbol) {
    return (
      symbol.declarations?.some(
        (declaration) => declaration.getSourceFile().fileName === bundle
      ) ?? false
    )
  }
  const lines: string[] = []
  const described = new Set<string>()
  const pending: [string, ts.Type][] = [[rootName, root]]
  for (let next = pending.pop(); next; next = pending.pop()) {
    const [owner, type] = next
    if (described.has(owner)) continue
    described.add(owner)
    for (const property of checker.getPropertiesOfType(type)) {
      const propertyType = checker.getTypeOfSymbol(property)
      const optional = property.flags & ts.SymbolFlags.Optional ? '?' : ''
      const text = checker.typeToString(
        propertyType,
        undefined,
        ts.TypeFormatFlags.NoTruncation
      )
      lines.push(`${owner}.${property.name}${optional}: ${text}`)
      for (const symbol of reachable(checker, propertyType, inBundle))
        pending.push([symbol.name, checker.getDeclaredTypeOfSymbol(symbol)])
    }
  }
  return lines.sort()
}
