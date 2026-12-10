const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER)

export function asSafeNumber(value: bigint): number | undefined {
  return value >= -MAX_SAFE && value <= MAX_SAFE ? Number(value) : undefined
}
