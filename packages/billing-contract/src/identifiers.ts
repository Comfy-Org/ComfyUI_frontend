const CONTRACT_IDENTIFIER = /^[A-Za-z0-9_-]{1,128}$/

export function isContractIdentifier(value: string): boolean {
  return CONTRACT_IDENTIFIER.test(value)
}
