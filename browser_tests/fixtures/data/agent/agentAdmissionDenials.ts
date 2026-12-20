import type {
  AgentAdmissionError,
  AgentPostMessageErrors,
} from '@comfyorg/ingest-types'

type AdmissionStatus = {
  [
    Status in keyof AgentPostMessageErrors
  ]: AgentPostMessageErrors[Status] extends AgentAdmissionError ? Status : never
}[keyof AgentPostMessageErrors]

type AdmissionTypeFor<Status extends AdmissionStatus> = Status extends 402
  ? 'PAYMENT_REQUIRED'
  : Status extends 503
    ? 'SERVICE_UNAVAILABLE'
    : never

export type AgentAdmissionDenialMock = {
  [Status in AdmissionStatus]: {
    status: Status
    body: AgentAdmissionError & { error: { type: AdmissionTypeFor<Status> } }
    retryAfterSeconds: number
  }
}[AdmissionStatus]

export const MANUAL_BLOCK_ADMISSION_MESSAGE =
  'This account cannot run the agent.'

export const MANUAL_BLOCK_ADMISSION_DENIAL = {
  status: 402,
  body: {
    error: {
      message: MANUAL_BLOCK_ADMISSION_MESSAGE,
      reason: 'manual_block',
      type: 'PAYMENT_REQUIRED',
    },
  },
  retryAfterSeconds: 45,
} satisfies AgentAdmissionDenialMock
