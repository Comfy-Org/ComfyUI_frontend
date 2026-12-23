import { reportError } from '@comfyorg/telemetry/reportError'
import { fromPartial } from '@total-typescript/shoehorn'
import type { AxiosAdapter, AxiosResponse } from 'axios'
import axios from 'axios'
import { expect, it, onTestFinished, vi } from 'vitest'

import {
  readAssetLineage,
  readLineageFile,
  readLineageSources,
} from '@/platform/assets/lineage/assetLineageApi'
import {
  ingestApiClient,
  setIngestApiAuth,
} from '@/platform/remote/ingest/ingestApi'
import { attachRetryableStatusRetry } from '@/utils/axiosRetryableStatus'

vi.mock(import('@comfyorg/telemetry/reportError'))

setIngestApiAuth({
  getWorkspaceAuthHeader: async () => ({ Authorization: 'Bearer token' }),
  getFirebaseAuthHeader: async () => ({ Authorization: 'Bearer firebase' }),
  attachRetryInterceptor: (client) =>
    attachRetryableStatusRetry(client, { sleep: async () => {} }),
})

function answerEveryRequest(send: AxiosAdapter) {
  const original = ingestApiClient.defaults.adapter
  ingestApiClient.defaults.adapter = send
  onTestFinished(() => {
    ingestApiClient.defaults.adapter = original
  })
}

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
  answerEveryRequest(send)
  return send
}

const { signal } = new AbortController()

it.for([
  { read: 'lineage', send: () => readAssetLineage('a-1', signal) },
  {
    read: 'copies',
    send: () =>
      readLineageSources('a-1', { slotRef: 'ref', limit: 10 }, signal),
  },
])(
  'reports a rate limit on the $read at once instead of retrying behind the panel',
  async ({ send }) => {
    const request = refuseEveryRequest()

    expect(await send()).toEqual({ status: 'limited', retryAfterSeconds: 2 })
    expect(request).toHaveBeenCalledOnce()
  },
)

it('retries a rate limited file by itself, since its row has no countdown', async () => {
  const request = refuseEveryRequest()

  expect(await readLineageFile('a-1', signal)).toMatchObject({
    status: 'limited',
  })
  expect(request.mock.calls.length).toBeGreaterThan(1)
})

it.for([
  {
    file: 'a generated file',
    fields: {
      tags: ['output'],
      job_id: '3f8fad5b-d9cb-469f-a165-70867728950e',
    },
    data: expect.objectContaining({
      user_metadata: expect.objectContaining({
        jobId: '3f8fad5b-d9cb-469f-a165-70867728950e',
      }),
    }),
  },
  {
    file: 'an upload',
    fields: { tags: ['input'] },
    data: expect.not.objectContaining({ user_metadata: expect.anything() }),
  },
])('links $file to the job that made it', async ({ fields, data }) => {
  answerEveryRequest(async (config) => ({
    config,
    status: 200,
    statusText: 'OK',
    headers: {},
    data: {
      id: 'a-1',
      name: 'a.png',
      created_at: '2026-12-10T12:00:00Z',
      updated_at: '2026-12-10T12:00:00Z',
      ...fields,
    },
  }))

  expect(await readLineageFile('a-1', signal)).toEqual({
    status: 'ok',
    data,
  })
})

it('reports a file it cannot read as failed instead of showing a broken row', async () => {
  answerEveryRequest(async (config) => ({
    config,
    status: 200,
    statusText: 'OK',
    headers: {},
    data: { id: 'a-1' },
  }))

  expect(await readLineageFile('a-1', signal)).toEqual({ status: 'failed' })
  expect(reportError).toHaveBeenCalledWith(
    expect.anything(),
    expect.objectContaining({ errorType: 'failure_parsing_lineage_file' }),
  )
})
