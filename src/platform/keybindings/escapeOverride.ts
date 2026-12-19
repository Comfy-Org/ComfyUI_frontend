export type EscapeOverride = (event: KeyboardEvent) => boolean

const overrides: EscapeOverride[] = []

export function registerEscapeOverride(handler: EscapeOverride): () => void {
  overrides.push(handler)
  return () => {
    const index = overrides.indexOf(handler)
    if (index !== -1) overrides.splice(index, 1)
  }
}

export function consultEscapeOverride(event: KeyboardEvent): boolean {
  for (let i = overrides.length - 1; i >= 0; i--) {
    if (overrides[i](event)) return true
  }
  return false
}

export function clearEscapeOverrides(): void {
  overrides.length = 0
}
