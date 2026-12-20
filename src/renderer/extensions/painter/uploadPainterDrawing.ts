import type { UploadImageResponse } from '@comfyorg/ingest-types'

import { useToast } from '@/components/ui/toast/toastStore'
import { t } from '@/i18n'
import { api } from '@/scripts/api'
import type { NodeId } from '@comfyorg/graph-model/nodeId'
import { getErrorMessage } from '@comfyorg/shared-frontend-utils/errorUtil'
import { createAnnotatedPath } from '@/utils/createAnnotatedPath'

type PainterUpload = { ok: true; path: string } | { ok: false; error: Error }

function uploadFailed(
  toastMessage: string,
  error: Error = new Error(toastMessage),
): PainterUpload {
  useToast().warning(toastMessage)
  return { ok: false, error }
}

export async function uploadPainterDrawing(
  nodeId: NodeId,
  blob: Blob,
): Promise<PainterUpload> {
  const body = new FormData()
  body.append('image', blob, `painter-${nodeId}-${Date.now()}.png`)
  body.append('type', 'input')
  body.append('subfolder', 'painter')

  let resp: Response
  try {
    resp = await api.fetchApi('/upload/image', { method: 'POST', body })
  } catch (cause) {
    const message = t('painter.uploadError', {
      status: 0,
      statusText: getErrorMessage(cause) ?? t('g.unknownError'),
    })
    return uploadFailed(message, new Error(message, { cause }))
  }

  if (resp.status !== 200) {
    const bodyText = await resp.text().catch(() => '')
    return uploadFailed(
      t('painter.uploadError', {
        status: resp.status,
        statusText: bodyText || resp.statusText || 'unknown error',
      }),
    )
  }

  let data: UploadImageResponse
  try {
    data = await resp.json()
  } catch (cause) {
    const message = t('painter.uploadError', {
      status: resp.status,
      statusText: getErrorMessage(cause) ?? t('g.unknownError'),
    })
    return uploadFailed(message, new Error(message, { cause }))
  }

  if (!data.name) {
    return uploadFailed(
      t('painter.uploadMissingName'),
      new Error(
        `Painter upload succeeded (${resp.status}) but response is missing 'name'`,
      ),
    )
  }

  return {
    ok: true,
    path: createAnnotatedPath(data.name, { subfolder: data.subfolder }),
  }
}
