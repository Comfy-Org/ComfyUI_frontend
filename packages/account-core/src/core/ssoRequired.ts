import { zErrorResponse } from '@comfyorg/ingest-types/zod'

export const SSO_REQUIRED_SERVER_CODE = 'sso_required'

export function isSsoRequiredRefusal(status: number, body: unknown): boolean {
  return (
    status === 403 &&
    zErrorResponse.safeParse(body).data?.code === SSO_REQUIRED_SERVER_CODE
  )
}

export function ssoRequiredOrganizationId(body: unknown): string | undefined {
  return zErrorResponse.safeParse(body).data?.organization_id || undefined
}

const ACCOUNT_OUTSIDE_ORGANIZATION_SERVER_CODE = 'account_outside_organization'

export function isAccountOutsideOrganizationRefusal(
  status: number,
  body: unknown,
): boolean {
  return (
    status === 403 &&
    zErrorResponse.safeParse(body).data?.code ===
      ACCOUNT_OUTSIDE_ORGANIZATION_SERVER_CODE
  )
}
