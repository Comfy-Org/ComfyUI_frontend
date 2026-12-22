import type { Request } from '@playwright/test'

export type NetworkPolicy = {
  origins: Set<string>
  unexpected: Set<string>
  violation: (request: Request) => string | undefined
}
