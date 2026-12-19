export type BackendTicket = `BE-${number}`

export function pendingServerFact<T>(_ticket: BackendTicket, value: T): T {
  return value
}
