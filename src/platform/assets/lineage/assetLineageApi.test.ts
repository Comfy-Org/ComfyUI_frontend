import { fromPartial } from '@total-typescript/shoehorn'
import type { AxiosAdapter, AxiosResponse } from 'axios'
import axios from 'axios'
import { expect, it, onTestFinished, vi } from 'vitest'

import { readAssetLineage } from '@/platform/assets/lineage/assetLineageApi'
import {
  ingestApiClient,
  setIngestApiAuth,
} from '@/platform/remote/ingest/ingestApi'
import { attachRetryableStatusRetry } from '@/utils/axiosRetryableStatus'

setIngestApiAuth({
  getWorkspaceAuthHeader: async () => ({ Authorization: 'Bearer token' }),
  getFirebaseAuthHeader: async () => ({ Authorization: 'Bearer firebase' }),
  attachRetryInterceptor: (client) =>
    attachRetryableStatusRetry(client, { sleep: async () => {} }),
})

function refuseEveryRequest() {
  const send = vi.fn<AxiosAdapter>(async (config) => {
    throw new axios.AxiosError(
      'refused',
      '429',
      config,
      undefined,
      fromPartial<AxiosResponse>({
        config,
        status: 429,
        data: {},
        headers: { 'retry-after': '2' },
      }),
    )
  })
  const original = ingestApiClient.defaults.adapter
  ingestApiClient.defaults.adapter = send
  onTestFinished(() => {
    ingestApiClient.defaults.adapter = original
  })
  return send
}

it('reports a rate limit at once instead of retrying behind the panel', async () => {
  const send = refuseEveryRequest()

  expect(await readAssetLineage('a-1', new AbortController().signal)).toEqual({
    status: 'limited',
    retryAfterSeconds: 2,
  })
  expect(send).toHaveBeenCalledOnce()
})
