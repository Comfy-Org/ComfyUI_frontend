import type { FactValue, ServerFact } from './serverFact'

export type BackendTicket = `BE-${number}`

export function pendingServerFact<Field extends string, T>(
  _ticket: BackendTicket,
  value: T,
): ServerFact<Field, FactValue<T>> {
  return value as ServerFact<Field, FactValue<T>>
}
