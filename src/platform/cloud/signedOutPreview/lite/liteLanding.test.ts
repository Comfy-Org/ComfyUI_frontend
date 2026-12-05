import { beforeEach, describe, expect, it, vi } from 'vitest'

import {
  LANDING_DRAFT_KEY,
  SIGNED_IN_RETURN_KEY
} from '@/platform/cloud/signedOutPreview/guestHandoff'
import type { LiteShare } from '@/platform/cloud/signedOutPreview/lite/liteLanding'
import {
  SESSION_READ_TIMEOUT_MS,
  SHARE_READ_TIMEOUT_MS,
  appPath,
  appSharePath,
  campaignFrom,
  handOffToSignUp,
  landingDraft,
  liteInputs,
  readListedShare,
  readShare,
  readsSignedIn,
  shareIdFrom,
  signUpLink
} from '@/platform/cloud/signedOutPreview/lite/liteLanding'

const GRAPH_ID = '33333333-3333-4333-8333-333333333333'
const COVER_URL = 'https://comfy-hub-assets.comfy.org/uploads/cover.png'
const STORED_IMAGE = '7a83.png'
const IMAGE_URL = `https://storage.example/bucket/${STORED_IMAGE}?signature=1`

function loadImage(id = 114, mode = 0) {
  return {
    id,
    type: 'LoadImage',
    mode,
    inputs: [
      { name: 'image', type: 'COMBO', widget: { name: 'image' } },
      { name: 'upload', type: 'IMAGEUPLOAD', widget: { name: 'upload' } }
    ],
    widgets_values: [STORED_IMAGE, 'image']
  }
}

function subgraphNode(
  values: unknown[] = ['a mouse', 1344, 6, 'model.safetensors']
) {
  return {
    id: 105,
    type: '4c314f31-ecda-4b08-ae98-faaba1bf613f',
    mode: 0,
    inputs: [
      { name: 'first_frame', type: 'IMAGE' },
      { name: 'prompt', type: 'STRING', widget: { name: 'prompt' } },
      { name: 'width', type: 'INT', widget: { name: 'width' } },
      {
        name: 'value_1',
        type: 'FLOAT',
        label: 'duration',
        widget: { name: 'value_1' }
      },
      { name: 'unet_name', type: 'COMBO', widget: { name: 'unet_name' } }
    ],
    widgets_values: values
  }
}

function body({
  nodes = [loadImage(), subgraphNode()] as unknown[],
  inputs = [
    [114, 'image'],
    [105, 'prompt']
  ] as unknown[],
  id = GRAPH_ID
} = {}) {
  return {
    share_id: 'share1',
    name: 'Mouse to video',
    thumbnail_type: 'image',
    thumbnail_url: COVER_URL,
    assets: [{ name: 'mouse.png', preview_url: IMAGE_URL }],
    workflow_json: {
      id,
      nodes,
      extra: { linearData: { inputs, outputs: [92] } }
    }
  }
}

function share(input: unknown = body()): LiteShare {
  const read = readShare(input, 'share1')
  if (!read) throw new Error('share did not read')
  return read
}

function widgetIdOf(nodeId: number | string, name: string) {
  return `${GRAPH_ID}:${nodeId}:${name}`
}

beforeEach(() => {
  sessionStorage.clear()
})

describe('the link the lite page was opened with', () => {
  it('reads the share id', () => {
    expect(shareIdFrom('?share=abc&utm_source=tiktok')).toBe('abc')
    expect(shareIdFrom('?share=')).toBeNull()
    expect(shareIdFrom('')).toBeNull()
  })

  it('keeps only the campaign keys, in order', () => {
    expect(
      campaignFrom(
        '?share=abc&utm_source=tiktok&preview=1&utm_campaign=h3&gclid=g&im_ref=r'
      )
    ).toEqual([
      ['utm_source', 'tiktok'],
      ['utm_campaign', 'h3'],
      ['gclid', 'g'],
      ['im_ref', 'r']
    ])
  })
})

describe('the addresses the lite page leaves for', () => {
  const campaign = campaignFrom('?utm_source=tiktok&utm_medium=social')

  it('opens the share in the app with the same campaign', () => {
    expect(appSharePath('abc', campaign)).toBe(
      '/?share=abc&utm_source=tiktok&utm_medium=social'
    )
    expect(appSharePath('abc', [])).toBe('/?share=abc')
  })

  it('opens the app with the same campaign when there is no share', () => {
    expect(appPath(campaign)).toBe('/?utm_source=tiktok&utm_medium=social')
    expect(appPath([])).toBe('/')
  })

  it('signs up with the share, the way back to it and the campaign', () => {
    const url = new URL(signUpLink('abc', campaign), 'https://cloud.example')

    expect(url.pathname).toBe('/cloud/signup')
    expect(decodeURIComponent(url.searchParams.get('previousFullPath')!)).toBe(
      '/?share=abc'
    )
    expect(url.searchParams.get('share')).toBe('abc')
    expect(url.searchParams.get('utm_source')).toBe('tiktok')
    expect(url.searchParams.get('utm_medium')).toBe('social')
  })
})

describe('readShare', () => {
  it('reads the title, the example and the files of a share', () => {
    const read = share()

    expect(read.shareId).toBe('share1')
    expect(read.title).toBe('Mouse to video')
    expect(read.graphId).toBe(GRAPH_ID)
    expect(read.example).toEqual({
      kind: 'image',
      src: 'https://comfy-hub-assets.comfy.org/cdn-cgi/image/width=640,format=auto,quality=82/uploads/cover.png'
    })
    expect(read.files.get(STORED_IMAGE)).toBe(IMAGE_URL)
    expect(read.files.get('mouse.png')).toBe(IMAGE_URL)
  })

  it('reads a video Hub cover as a video example', () => {
    const read = share({
      ...body(),
      thumbnail_type: 'video',
      thumbnail_url: 'https://comfy-hub-assets.comfy.org/uploads/cover.mp4'
    })

    expect(read.example).toEqual({
      kind: 'video',
      src: 'https://comfy-hub-assets.comfy.org/uploads/cover.mp4'
    })
  })

  it('has no example for a share with no Hub cover', () => {
    const read = share({
      ...body(),
      thumbnail_type: undefined,
      thumbnail_url: undefined
    })

    expect(read.example).toBeUndefined()
  })

  it('falls back to the requested share id', () => {
    expect(readShare({ ...body(), share_id: undefined }, 'abc')?.shareId).toBe(
      'abc'
    )
  })

  it.for([
    { name: 'null', input: null },
    { name: 'an array', input: [] },
    { name: 'an empty object', input: {} },
    { name: 'a body without nodes', input: { workflow_json: {} } },
    {
      name: 'a body whose nodes are not a list',
      input: { workflow_json: { nodes: 1 } }
    }
  ])('reads nothing from $name', ({ input }) => {
    expect(readShare(input, 'abc')).toBeNull()
  })
})

describe('liteInputs from the author inputs', () => {
  it("maps the pilot share's picture and prompt to the app's widget ids", () => {
    expect(liteInputs(share())).toEqual([
      {
        kind: 'media',
        id: widgetIdOf(114, 'image'),
        label: 'image',
        src: IMAGE_URL,
        video: false
      },
      {
        kind: 'text',
        id: widgetIdOf(105, 'prompt'),
        label: 'prompt',
        value: 'a mouse'
      }
    ])
  })

  it('reads an input stored as a widget id', () => {
    const inputs = liteInputs(
      share(body({ inputs: [[widgetIdOf(105, 'prompt'), 'Describe it']] }))
    )

    expect(inputs).toEqual([
      {
        kind: 'text',
        id: widgetIdOf(105, 'prompt'),
        label: 'Describe it',
        value: 'a mouse'
      }
    ])
  })

  it('shows a number read-only under its label', () => {
    expect(liteInputs(share(body({ inputs: [[105, 'value_1']] })))).toEqual([
      {
        kind: 'value',
        id: widgetIdOf(105, 'value_1'),
        label: 'duration',
        value: 6
      }
    ])
  })

  it.for([
    { name: 'a model list', inputs: [[105, 'unet_name']] },
    { name: 'a missing node', inputs: [[7, 'prompt']] },
    { name: 'a node locator', inputs: [['sub:3', 'prompt']] },
    { name: 'a malformed entry', inputs: [['105'], 'prompt'] }
  ])('leaves out $name', ({ inputs }) => {
    expect(liteInputs(share(body({ inputs })))).toEqual([])
  })

  it('leaves out a picture the share has no file for', () => {
    const read = share({ ...body(), assets: [] })

    expect(liteInputs(read).map((input) => input.kind)).toEqual(['text'])
  })

  it('trusts a later value only when every widget has one', () => {
    const short = subgraphNode([1344, 6])
    const read = share(body({ nodes: [short], inputs: [[105, 'width']] }))

    expect(liteInputs(read)).toEqual([])
  })

  it('reads values saved by name', () => {
    const named = { ...subgraphNode(), widgets_values: { prompt: 'by name' } }
    const read = share(body({ nodes: [named], inputs: [[105, 'prompt']] }))

    expect(liteInputs(read)).toMatchObject([{ kind: 'text', value: 'by name' }])
  })

  it('leaves out a widget whose values the app quarantined', () => {
    const quarantined = {
      ...subgraphNode(),
      properties: { proxyWidgetErrorQuarantine: {} }
    }
    const read = share(
      body({ nodes: [quarantined], inputs: [[105, 'prompt']] })
    )

    expect(liteInputs(read)).toEqual([])
  })

  it("uses the id 'root' for a workflow without an id", () => {
    const input = body({ inputs: [[105, 'prompt']] })
    const read = share({
      ...input,
      workflow_json: { ...input.workflow_json, id: undefined }
    })

    expect(liteInputs(read)).toMatchObject([{ id: 'root:105:prompt' }])
  })
})

describe('liteInputs without author inputs', () => {
  it('picks the prompts, then the upload pickers, of live nodes', () => {
    const note = {
      id: 3,
      type: 'Note',
      inputs: [{ name: 'text', type: 'STRING', widget: { name: 'text' } }],
      widgets_values: ['a note']
    }
    const read = share(
      body({
        nodes: [note, loadImage(), loadImage(115, 4), subgraphNode()],
        inputs: []
      })
    )

    expect(liteInputs(read).map((input) => input.id)).toEqual([
      widgetIdOf(105, 'prompt'),
      widgetIdOf(114, 'image')
    ])
  })
})

describe('landingDraft', () => {
  it("keeps the edited prompt in the full app's draft format", () => {
    const inputs = liteInputs(share())
    const edits = new Map([[widgetIdOf(105, 'prompt'), 'a glowing mouse']])

    expect(landingDraft('share1', inputs, edits)).toEqual({
      shareId: 'share1',
      values: { [widgetIdOf(105, 'prompt')]: 'a glowing mouse' }
    })
  })

  it('keeps an untouched prompt as the share had it', () => {
    expect(landingDraft('share1', liteInputs(share()), new Map())).toEqual({
      shareId: 'share1',
      values: { [widgetIdOf(105, 'prompt')]: 'a mouse' }
    })
  })
})

describe('handOffToSignUp', () => {
  it('stores the draft and the return marker, then gives the sign-up link', () => {
    const read = share()
    const campaign = campaignFrom('?utm_source=tiktok')
    const edits = new Map([[widgetIdOf(105, 'prompt'), 'a glowing mouse']])

    const link = handOffToSignUp(
      'share1',
      read,
      liteInputs(read),
      edits,
      campaign
    )

    expect(link).toBe(signUpLink('share1', campaign))
    expect(JSON.parse(sessionStorage.getItem(LANDING_DRAFT_KEY)!)).toEqual({
      shareId: 'share1',
      values: { [widgetIdOf(105, 'prompt')]: 'a glowing mouse' }
    })
    expect(sessionStorage.getItem(SIGNED_IN_RETURN_KEY)).toBe('share1')
  })
})

describe('readListedShare', () => {
  it('reads a listed share without credentials', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response(JSON.stringify(body()), { status: 200 })
    )

    const read = await readListedShare('share 1', fetchImpl)

    expect(read?.title).toBe('Mouse to video')
    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/signed_out/shares/share%201',
      expect.objectContaining({ credentials: 'omit' })
    )
  })

  it.for([404, 403, 500, 204])('reads nothing on %i', async (status) => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response(status === 204 ? null : '{}', { status })
    )

    expect(await readListedShare('share1', fetchImpl)).toBeNull()
  })

  it('reads nothing when the request fails', async () => {
    const fetchImpl = vi.fn<typeof fetch>(async () => {
      throw new TypeError('offline')
    })

    expect(await readListedShare('share1', fetchImpl)).toBeNull()
  })

  it('reads nothing when the body is not a share', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response('not json', { status: 200 })
    )

    expect(await readListedShare('share1', fetchImpl)).toBeNull()
  })

  it('gives up after the timeout', async () => {
    const deadline = new AbortController()
    const timeout = vi
      .spyOn(AbortSignal, 'timeout')
      .mockReturnValue(deadline.signal)
    const fetchImpl = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(new DOMException('timed out', 'TimeoutError'))
          )
        })
    )

    const read = readListedShare('share1', fetchImpl)
    deadline.abort()

    expect(await read).toBeNull()
    expect(timeout).toHaveBeenCalledWith(SHARE_READ_TIMEOUT_MS)
  })
})

describe('readsSignedIn', () => {
  it('asks the session with the cookie', async () => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response('{}', { status: 200 })
    )

    expect(await readsSignedIn(fetchImpl)).toBe(true)
    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/auth/session',
      expect.objectContaining({ credentials: 'include', cache: 'no-store' })
    )
  })

  it.for([401, 500])('is signed out on %i', async (status) => {
    const fetchImpl = vi.fn<typeof fetch>(
      async () => new Response('{}', { status })
    )

    expect(await readsSignedIn(fetchImpl)).toBe(false)
  })

  it('is signed out when the session read times out', async () => {
    vi.useFakeTimers()
    const fetchImpl = vi.fn<typeof fetch>(
      (_input, init) =>
        new Promise((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () =>
            reject(init.signal?.reason)
          )
        })
    )

    const signedIn = readsSignedIn(fetchImpl)
    await vi.advanceTimersByTimeAsync(SESSION_READ_TIMEOUT_MS)

    expect(await signedIn).toBe(false)
    vi.useRealTimers()
  })
})
