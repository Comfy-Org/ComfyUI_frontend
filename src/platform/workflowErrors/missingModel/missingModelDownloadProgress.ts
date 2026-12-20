import type { MissingModelDownloadState } from '@/platform/workflowErrors/missingModel/missingModelDownloadStore'
import { formatSize } from '@/utils/formatUtil'

export function formatDownloadedBytes(
  state: MissingModelDownloadState,
): string | undefined {
  if (state.status !== 'downloading') return undefined
  const { receivedBytes, totalBytes } = state
  if (
    receivedBytes !== null &&
    totalBytes !== null &&
    totalBytes > 0 &&
    receivedBytes <= totalBytes
  ) {
    return `${formatSize(receivedBytes)} / ${formatSize(totalBytes)}`
  }
  if (receivedBytes !== null) return formatSize(receivedBytes)
  return undefined
}
