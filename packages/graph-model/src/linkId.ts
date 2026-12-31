export type LinkId = number & { readonly __brand: 'LinkId' }

export function toLinkId(value: number): LinkId {
  return value as LinkId
}

export function parseLinkId(value: string): LinkId | undefined {
  const id = Number(value)
  return Number.isSafeInteger(id) && String(id) === value
    ? toLinkId(id)
    : undefined
}

function digitsAtMost(max: string): string[] {
  const below = max.split('').flatMap((digit, index) => {
    const lowest = index === 0 ? 1 : 0
    const value = Number(digit)
    if (value <= lowest) return []
    const rest = max.length - index - 1
    return [`${max.slice(0, index)}[${lowest}-${value - 1}][0-9]{${rest}}`]
  })
  return [...below, max]
}

const MAX_LINK_ID = String(Number.MAX_SAFE_INTEGER)

/** The strings `parseLinkId` accepts, as an RE2-safe pattern. */
export const canonicalLinkIdPattern = new RegExp(
  `^(?:0|-?(?:[1-9][0-9]{0,${MAX_LINK_ID.length - 2}}|${digitsAtMost(MAX_LINK_ID).join('|')}))$`,
)
