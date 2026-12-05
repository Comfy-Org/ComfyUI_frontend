import { describe, expect, it, vi } from 'vitest'

import {
  catalogExample,
  fetchCatalogShare
} from '@/platform/cloud/signedOutPreview/shareExample'

const SHARE_ID = 'cd0c4f9f61a4'
const SLUG = `seedance-2-5-reference-to-video-${SHARE_ID}`
const LOOKUP_URL = `/api/v1/catalog/legacy/hub/${SHARE_ID}`
const ITEMS_URL = `/api/v1/catalog/items?type=workflow&slug=${SLUG}`

const EXAMPLE = '/catalog-media/217789fd-5c3b/7dab99a7-686b'
const EXAMPLE_STILL = '/catalog-media/050c179b-bafd/057d631e-56cb'
const HERO = '/catalog-media/360fb62b-512f/7602005b-d460'
const STILL = '/catalog-media/c37fc350-f007/8162e75e-6ad8'

function bytes(path: string): string {
  return path.replace('/catalog-media/', '/api/v1/catalog/media/')
}

function record(
  media: Record<string, [path: string, type: string]>,
  fields: Record<string, unknown> = {}
): Record<string, unknown> {
  return {
    title: 'Seedance 2.5: Reference to Video',
    description: 'Generate reference-driven videos with Seedance 2.5.',
    cloud_share_url: `https://cloud.comfy.org/?share=${SHARE_ID}`,
    website_media: Object.fromEntries(
      Object.entries(media).map(([key, [path]]) => [key, path])
    ),
    website_media_types: Object.fromEntries(
      Object.entries(media).map(([key, [, type]]) => [key, type])
    ),
    ...fields
  }
}

const FULL = record({
  '$.examples[0].media': [EXAMPLE, 'video/mp4'],
  '$.examples[0].static_thumb': [EXAMPLE_STILL, 'image/webp'],
  '$.hero': [HERO, 'image/webp'],
  '$.static_thumb': [STILL, 'image/webp']
})

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' }
  })
}

function catalog(
  data: Record<string, unknown> | undefined,
  lookup: Response = json({
    path: `/hub/workflows/${SLUG}/`,
    slug: SLUG,
    type: 'workflow'
  })
) {
  return vi.fn(async (url: string, _init?: RequestInit) => {
    if (url === LOOKUP_URL) return lookup
    if (url === ITEMS_URL)
      return json({
        generation: 1150,
        has_more: false,
        items: data
          ? [{ slug: `/hub/workflows/${SLUG}`, kind: 'WORKFLOW', data }]
          : [],
        page_size: 20,
        revision_id: 1144
      })
    return json({}, 404)
  })
}

describe('catalogExample', () => {
  it.for([
    {
      title: 'a video example plays with its own still in front',
      data: FULL,
      want: {
        kind: 'video',
        src: bytes(EXAMPLE),
        still: bytes(EXAMPLE_STILL)
      }
    },
    {
      title: 'an image example gets its own still in front',
      data: record({
        '$.examples[0].media': [EXAMPLE, 'image/png'],
        '$.examples[0].static_thumb': [EXAMPLE_STILL, 'image/webp'],
        '$.hero': [HERO, 'image/webp']
      }),
      want: { kind: 'image', src: bytes(EXAMPLE), still: bytes(EXAMPLE_STILL) }
    },
    {
      title:
        'a video example with no still of its own gets the record still in front',
      data: record({
        '$.examples[0].media': [EXAMPLE, 'video/mp4'],
        '$.static_thumb': [STILL, 'image/webp']
      }),
      want: { kind: 'video', src: bytes(EXAMPLE), still: bytes(STILL) }
    },
    {
      title:
        'an image example with no still of its own gets the record still in front',
      data: record({
        '$.examples[0].media': [EXAMPLE, 'image/png'],
        '$.static_thumb': [STILL, 'image/webp']
      }),
      want: { kind: 'image', src: bytes(EXAMPLE), still: bytes(STILL) }
    },
    {
      title: 'a still that is not a picture is not used',
      data: record({
        '$.examples[0].media': [EXAMPLE, 'video/mp4'],
        '$.examples[0].static_thumb': [EXAMPLE_STILL, 'video/mp4']
      }),
      want: { kind: 'video', src: bytes(EXAMPLE) }
    },
    {
      title: 'a video example with no still at all has none',
      data: record({ '$.examples[0].media': [EXAMPLE, 'video/mp4'] }),
      want: { kind: 'video', src: bytes(EXAMPLE) }
    },
    {
      title: 'no example falls back to the hero with the record still',
      data: record({
        '$.hero': [HERO, 'image/webp'],
        '$.static_thumb': [STILL, 'image/webp']
      }),
      want: { kind: 'image', src: bytes(HERO), still: bytes(STILL) }
    },
    {
      title: 'a video hero plays with the record still in front',
      data: record({
        '$.hero': [HERO, 'video/mp4'],
        '$.static_thumb': [STILL, 'image/webp']
      }),
      want: { kind: 'video', src: bytes(HERO), still: bytes(STILL) }
    },
    {
      title: 'no example and no hero falls back to the still alone',
      data: record({ '$.static_thumb': [STILL, 'image/webp'] }),
      want: { kind: 'image', src: bytes(STILL) }
    },
    {
      title: 'an example of a type the page cannot show falls through',
      data: record({
        '$.examples[0].media': [EXAMPLE, 'audio/mpeg'],
        '$.hero': [HERO, 'image/webp']
      }),
      want: { kind: 'image', src: bytes(HERO) }
    },
    {
      title: 'a media path that is not a catalog media path falls through',
      data: record({
        '$.examples[0].media': ['https://evil.example/x.mp4', 'video/mp4'],
        '$.hero': [HERO, 'image/webp']
      }),
      want: { kind: 'image', src: bytes(HERO) }
    },
    {
      title: 'a record with no media has no example',
      data: record({}),
      want: undefined
    }
  ])('$title', ({ data, want }) => {
    expect(catalogExample(data)).toEqual(want)
  })

  it.for([
    {
      title: "the example's own size",
      sizes: {
        '$.examples[0].media': [1280, 720],
        '$.examples[0].static_thumb': [960, 540]
      },
      want: { width: 1280, height: 720 }
    },
    {
      title: "the still's size when the example has none",
      sizes: { '$.examples[0].static_thumb': [960, 540] },
      want: { width: 960, height: 540 }
    },
    {
      title: 'no size when neither has one',
      sizes: {},
      want: undefined
    },
    {
      title: 'no size from a malformed entry',
      sizes: {
        '$.examples[0].media': [1280],
        '$.examples[0].static_thumb': [0, 540]
      },
      want: undefined
    },
    {
      title: 'no size from a non-number entry',
      sizes: { '$.examples[0].media': ['1280', '720'] },
      want: undefined
    }
  ])('sizes the box from $title', ({ sizes, want }) => {
    const data = { ...FULL, website_media_sizes: sizes }

    expect(catalogExample(data)?.size).toEqual(want)
  })
})

describe('fetchCatalogShare', () => {
  it('finds the record by share id, then reads its title, description and example', async () => {
    const fetchImpl = catalog(FULL)

    await expect(fetchCatalogShare(SHARE_ID, fetchImpl)).resolves.toEqual({
      title: 'Seedance 2.5: Reference to Video',
      description: 'Generate reference-driven videos with Seedance 2.5.',
      example: {
        kind: 'video',
        src: bytes(EXAMPLE),
        still: bytes(EXAMPLE_STILL)
      }
    })
    expect(fetchImpl.mock.calls.map(([url]) => url)).toEqual([
      LOOKUP_URL,
      ITEMS_URL
    ])
  })

  it('asks for the record only after the share id lookup answers', async () => {
    let answerLookup: (response: Response) => void = () => {}
    const fetchImpl = vi.fn((url: string) =>
      url === LOOKUP_URL
        ? new Promise<Response>((resolve) => {
            answerLookup = resolve
          })
        : Promise.resolve(
            json({ items: [{ data: FULL }], has_more: false, page_size: 20 })
          )
    )

    const pending = fetchCatalogShare(SHARE_ID, fetchImpl)
    await Promise.resolve()

    expect(fetchImpl).toHaveBeenCalledTimes(1)
    answerLookup(json({ slug: SLUG, type: 'workflow', path: '/' }))
    await expect(pending).resolves.toMatchObject({
      title: 'Seedance 2.5: Reference to Video'
    })
    expect(fetchImpl).toHaveBeenCalledTimes(2)
  })

  it('leaves out a blank title and description', async () => {
    const fetchImpl = catalog(record({}, { title: ' ', description: '' }))

    await expect(fetchCatalogShare(SHARE_ID, fetchImpl)).resolves.toEqual({
      title: undefined,
      description: undefined,
      example: undefined
    })
  })

  it.for([
    { title: 'the lookup answers 404', lookup: json({}, 404) },
    { title: 'the lookup answers 503', lookup: json({}, 503) },
    {
      title: 'the lookup points at a model, not a workflow',
      lookup: json({ slug: SLUG, type: 'model', path: '/' })
    },
    {
      title: 'the lookup has no slug',
      lookup: json({ type: 'workflow', path: '/' })
    }
  ])('has nothing when $title', async ({ lookup }) => {
    const fetchImpl = catalog(FULL, lookup)

    await expect(fetchCatalogShare(SHARE_ID, fetchImpl)).resolves.toBe(
      undefined
    )
  })

  it.for([
    { title: 'answers 404', response: json({}, 404) },
    { title: 'answers 503', response: json({}, 503) },
    {
      title: 'has no record for the slug',
      response: json({ items: [], has_more: false })
    },
    { title: 'answers null items', response: json({ items: null }) }
  ])('has nothing when the record read $title', async ({ response }) => {
    const fetchImpl = vi.fn(async (url: string) =>
      url === LOOKUP_URL
        ? json({ slug: SLUG, type: 'workflow', path: '/' })
        : response
    )

    await expect(fetchCatalogShare(SHARE_ID, fetchImpl)).resolves.toBe(
      undefined
    )
  })

  it('has nothing on a network error', async () => {
    const fetchImpl = vi.fn(async () => {
      throw new TypeError('Failed to fetch')
    })

    await expect(fetchCatalogShare(SHARE_ID, fetchImpl)).resolves.toBe(
      undefined
    )
  })

  it('has nothing when the catalog does not answer in time', async () => {
    const fetchImpl = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          const signal = init?.signal
          signal?.addEventListener('abort', () => reject(signal.reason))
        })
    )

    await expect(fetchCatalogShare(SHARE_ID, fetchImpl, 10)).resolves.toBe(
      undefined
    )
    expect(fetchImpl).toHaveBeenCalledTimes(1)
  })

  it('gives both reads the same time limit', async () => {
    const fetchImpl = catalog(FULL)

    await fetchCatalogShare(SHARE_ID, fetchImpl)

    const [first, second] = fetchImpl.mock.calls.map(([, init]) => init?.signal)
    expect(first).toBeInstanceOf(AbortSignal)
    expect(second).toBe(first)
  })

  it('escapes the share id in the lookup path', async () => {
    const fetchImpl = catalog(FULL)

    await fetchCatalogShare('a/b?c', fetchImpl)

    expect(fetchImpl).toHaveBeenCalledWith(
      '/api/v1/catalog/legacy/hub/a%2Fb%3Fc',
      expect.anything()
    )
  })
})
