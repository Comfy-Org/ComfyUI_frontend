import axios from 'axios'
import { describe, expect, it, vi } from 'vitest'

import { ComfyApi } from './ComfyApi'

function createApi() {
  const api = new ComfyApi({
    isCloud: true,
    featureFlagOverride: () => undefined,
    onFreeMemory: () => {},
  })
  vi.spyOn(api, 'fileURL').mockImplementation((route) => route)
  return api
}

const index = [{ moduleName: 'default', title: 'Image', templates: [] }]

function jsonResponse(data: unknown) {
  return { data, headers: { 'content-type': 'application/json' } }
}

describe('ComfyApi core template index', () => {
  it('returns a failure outcome when the index does not load', async () => {
    const error = new Error('Network Error')
    vi.spyOn(axios, 'get').mockRejectedValue(error)

    expect(await createApi().fetchCoreWorkflowTemplates()).toEqual({
      ok: false,
      error,
    })
  })

  it('falls back to the English index when the localized one does not load', async () => {
    vi.spyOn(axios, 'get')
      .mockRejectedValueOnce(new Error('Not Found'))
      .mockResolvedValueOnce(jsonResponse(index))

    expect(await createApi().fetchCoreWorkflowTemplates('ja')).toEqual({
      ok: true,
      templates: index,
    })
  })

  it('returns a failure outcome when the index is not JSON', async () => {
    vi.spyOn(axios, 'get').mockResolvedValue({
      data: '<!doctype html>',
      headers: { 'content-type': 'text/html' },
    })

    expect(await createApi().fetchCoreWorkflowTemplates()).toMatchObject({
      ok: false,
    })
  })

  it('falls back to the English index when the localized one is not JSON', async () => {
    const get = vi
      .spyOn(axios, 'get')
      .mockResolvedValueOnce({
        data: '<!doctype html>',
        headers: { 'content-type': 'text/html' },
      })
      .mockResolvedValueOnce(jsonResponse(index))

    expect(await createApi().fetchCoreWorkflowTemplates('ja')).toEqual({
      ok: true,
      templates: index,
    })
    expect(get).toHaveBeenLastCalledWith('/templates/index.json')
  })

  it('keeps the old empty list for callers of getCoreWorkflowTemplates', async () => {
    vi.spyOn(axios, 'get').mockRejectedValue(new Error('Network Error'))

    expect(await createApi().getCoreWorkflowTemplates()).toEqual([])
    expect(console.error).toHaveBeenCalledWith(
      'Error loading core workflow templates:',
      expect.any(Error),
    )
  })
})
