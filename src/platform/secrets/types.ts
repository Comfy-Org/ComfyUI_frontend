import type {
  CredentialOption,
  SecretProvider as SecretProviderSchema,
  SecretResponse,
} from '@comfyorg/ingest-types'

export type SecretMetadata = SecretResponse

export type FirstClassSecretProvider = 'huggingface' | 'civitai'

export type SecretProviderInfo = SecretProviderSchema

export type SecretInputType = CredentialOption['input_type']

export type SecretCredentialType = CredentialOption['credential_type']

export type SecretCredentialOption = CredentialOption

export interface SecretCreateRequest {
  name: string
  secret_value: string
  provider?: string
  credential_type?: SecretCredentialType
}

export interface SecretUpdateRequest {
  name?: string
  secret_value?: string
}

export const SECRET_ERROR_CODES = [
  'INVALID_REQUEST',
  'INVALID_PROVIDER',
  'DUPLICATE_NAME',
  'DUPLICATE_PROVIDER',
  'FORBIDDEN',
  'NOT_FOUND',
] as const

export type SecretErrorCode = (typeof SECRET_ERROR_CODES)[number]
