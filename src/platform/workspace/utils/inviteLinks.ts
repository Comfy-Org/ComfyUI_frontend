import { reportError } from '@comfyorg/telemetry/reportError'

import { writeClipboardText } from '@/base/common/clipboard'
import { PRESERVED_QUERY_NAMESPACES } from '@/platform/navigation/preservedQueryNamespaces'

export function buildInviteLink(token: string): string {
  const url = new URL(window.location.origin)
  url.searchParams.set(PRESERVED_QUERY_NAMESPACES.INVITE, token)
  return url.toString()
}

export function formatInviteLinksForCopy(
  rows: ReadonlyArray<{ email: string; url: string }>,
): string {
  if (rows.length === 1) return rows[0].url
  return rows.map(({ email, url }) => `${email}\t${url}`).join('\n')
}

export async function copyTextSilently(text: string): Promise<boolean> {
  const copied = await writeClipboardText(text)
  if (!copied) {
    reportError(new Error('Clipboard copy reported failure'), {
      errorType: 'error_copying_invite_link',
      surface: 'workspace',
    })
  }
  return copied
}
