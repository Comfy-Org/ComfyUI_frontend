import { createUuidv4 } from '@/utils/uuid'

let clientSessionId: string | undefined

export function agentClientSessionId(): string {
  clientSessionId ??= createUuidv4()
  return clientSessionId
}
