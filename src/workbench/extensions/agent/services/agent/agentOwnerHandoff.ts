import { peekLastAgentCredential } from './agentAuth'

let pendingPreviousCredential: string | null = null

export function rememberPreviousCredentialForHandoff(
  credential: string | null,
): void {
  pendingPreviousCredential = credential
}

export function takePendingPreviousCredential(): string | null {
  const credential = pendingPreviousCredential
  pendingPreviousCredential = null
  return credential
}

export function captureOutgoingCredentialForHandoff(): void {
  rememberPreviousCredentialForHandoff(peekLastAgentCredential())
}
