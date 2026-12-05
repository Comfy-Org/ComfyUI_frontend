import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import {
  guestReturnPending,
  isSignedOutPreview
} from '@/platform/cloud/signedOutPreview/signedOutPreview'
import {
  chooseLandingInputs,
  holdSplashForLanding,
  openSharedAppLanding,
  releaseSplash,
  saveLandingDraft,
  splashHeldForLanding,
  useSharedAppLanding
} from '@/platform/cloud/signedOutPreview/sharedAppLanding'
import type { LoadedComfyWorkflow } from '@/platform/workflow/management/stores/comfyWorkflow'
import { useWorkflowStore } from '@/platform/workflow/management/stores/workflowStore'
import type { SharedWorkflowPayload } from '@/platform/workflow/sharing/types/shareTypes'
import { useAppModeStore } from '@/stores/appModeStore'

const graph = vi.hoisted(() => ({ nodes: [] as LGraphNode[] }))

vi.mock<unknown>(import('@/scripts/app'), () => ({
  app: {
    get rootGraph() {
      return {
        nodes: graph.nodes,
        getNodeById: (id: unknown) =>
          graph.nodes.find((node) => String(node.id) === String(id)) ?? null
      }
    }
  }
}))

vi.mock(import('@/scripts/api'))

vi.mock(import('@/platform/cloud/signedOutPreview/signedOutPreview'), () => ({
  isSignedOutPreview: vi.fn(() => true),
  guestReturnPending: vi.fn(() => false)
}))

const GRAPH_ID = '11111111-1111-4111-8111-111111111111'

interface WidgetSpec {
  name: string
  type: string
  value?: string | number
  label?: string
}

function makeNode(
  id: number,
  type: string,
  widgets: WidgetSpec[],
  mode = LGraphEventMode.ALWAYS
): LGraphNode {
  return fromAny<LGraphNode, unknown>({
    id,
    type,
    mode,
    widgets: widgets.map((widget) => ({
      ...widget,
      widgetId: `${GRAPH_ID}:${id}:${widget.name}` as WidgetId
    }))
  })
}

function idOf(nodeId: number, name: string): WidgetId {
  return `${GRAPH_ID}:${nodeId}:${name}` as WidgetId
}

const IMAGE_COVER = 'https://comfy-hub-assets.comfy.org/uploads/cover.png'
const RESIZED_IMAGE_COVER =
  'https://comfy-hub-assets.comfy.org/cdn-cgi/image/width=640,format=auto,quality=82/uploads/cover.png'
const VIDEO_COVER = 'https://comfy-hub-assets.comfy.org/uploads/cover.mp4'

function payload(
  shareId = 'share1',
  cover?: SharedWorkflowPayload['cover']
): SharedWorkflowPayload {
  return {
    assets: [],
    cover,
    listed: true,
    name: 'Mouse to video',
    publishedAt: null,
    shareId,
    workflowId: fromAny('workflow1'),
    workflowJson: fromPartial<ComfyWorkflowJSON>({})
  }
}

const prompt = { name: 'prompt', type: 'customtext', value: 'a mouse' }
const loadImage = makeNode(1, 'LoadImage', [
  { name: 'image', type: 'combo', value: 'mouse.png' },
  { name: 'upload', type: 'button' }
])
const generator = makeNode(2, 'MiniMaxH3ImageToVideo', [
  prompt,
  { name: 'seed', type: 'number', value: 1 },
  { name: 'resolution', type: 'combo', value: '768P' },
  { name: 'duration', type: 'combo', value: 6 },
  { name: 'aspect_ratio', type: 'combo', value: '1:1' }
])
const note = makeNode(3, 'Note', [{ name: 'text', type: 'textarea' }])
const muted = makeNode(
  4,
  'CLIPTextEncode',
  [{ name: 'text', type: 'textarea' }],
  LGraphEventMode.NEVER
)

beforeEach(() => {
  sessionStorage.clear()
  graph.nodes = []
  useAppModeStore().selectedInputs = []
  vi.mocked(isSignedOutPreview).mockReturnValue(true)
  vi.mocked(guestReturnPending).mockReturnValue(false)
  useSharedAppLanding().value = null
  releaseSplash()
  document.getElementById('splash-loader')?.remove()
})

describe('chooseLandingInputs', () => {
  it.for([
    {
      title: 'prompt, two settings of its node, then the file pickers',
      nodes: [loadImage, generator],
      want: [
        idOf(2, 'prompt'),
        idOf(2, 'duration'),
        idOf(2, 'aspect_ratio'),
        idOf(1, 'image')
      ]
    },
    {
      title: 'nothing from notes or muted nodes',
      nodes: [note, muted],
      want: []
    },
    {
      title: 'only file pickers when there is no prompt',
      nodes: [loadImage],
      want: [idOf(1, 'image')]
    }
  ])('picks $title', ({ nodes, want }) => {
    expect(chooseLandingInputs(nodes).map(([id]) => id)).toEqual(want)
  })

  it("labels an input by the widget's label, then its name", () => {
    const labelled = makeNode(5, 'CLIPTextEncode', [
      { name: 'text', type: 'textarea', label: 'Describe it' }
    ])
    expect(chooseLandingInputs([labelled, loadImage])).toEqual([
      [idOf(5, 'text'), 'Describe it'],
      [idOf(1, 'image'), 'image']
    ])
  })
})

describe('openSharedAppLanding', () => {
  it.for([
    { guest: true, returningGuest: false, opens: true },
    { guest: false, returningGuest: true, opens: true },
    { guest: false, returningGuest: false, opens: false }
  ])(
    'guest $guest, back from sign-up $returningGuest: opens $opens',
    ({ guest, returningGuest, opens }) => {
      vi.mocked(isSignedOutPreview).mockReturnValue(guest)
      graph.nodes = [generator]

      expect(openSharedAppLanding(payload(), { returningGuest })).toBe(opens)
      expect(useSharedAppLanding().value !== null).toBe(opens)
    }
  )

  it("shows the author's app inputs when the share has them", () => {
    graph.nodes = [loadImage, generator]
    useAppModeStore().selectedInputs = [[idOf(2, 'prompt'), 'Prompt']]

    openSharedAppLanding(payload())

    expect(useSharedAppLanding().value).toEqual({
      shareId: 'share1',
      title: 'Mouse to video',
      inputs: [[idOf(2, 'prompt'), 'Prompt']]
    })
  })

  it.for([
    {
      cover: { thumbnail_type: 'image', thumbnail_url: IMAGE_COVER },
      example: { kind: 'image', src: RESIZED_IMAGE_COVER }
    },
    {
      cover: { thumbnail_type: 'video', thumbnail_url: VIDEO_COVER },
      example: { kind: 'video', src: VIDEO_COVER }
    }
  ])(
    "shows the share's $cover.thumbnail_type Hub cover as the example",
    ({ cover, example }) => {
      graph.nodes = [generator]

      openSharedAppLanding(payload('share1', cover))

      expect(useSharedAppLanding().value?.example).toEqual(example)
    }
  )

  it('has no example when the share has no Hub cover', () => {
    graph.nodes = [generator]

    openSharedAppLanding(payload())

    expect(useSharedAppLanding().value?.example).toBeUndefined()
  })

  it.for([
    { next: 'another workflow', closes: true },
    { next: 'the shared workflow again', closes: false }
  ])('when $next becomes active, closes: $closes', async ({ next, closes }) => {
    const workflowStore = useWorkflowStore()
    const shared = fromPartial<LoadedComfyWorkflow>({ path: 'shared.json' })
    workflowStore.activeWorkflow = shared
    graph.nodes = [generator]
    openSharedAppLanding(payload())

    workflowStore.activeWorkflow =
      next === 'another workflow'
        ? fromPartial<LoadedComfyWorkflow>({ path: 'mine.json' })
        : shared
    await nextTick()

    expect(useSharedAppLanding().value === null).toBe(closes)
  })

  it('closes a landing left from an earlier share when it does not apply', () => {
    graph.nodes = [generator]
    openSharedAppLanding(payload())

    vi.mocked(isSignedOutPreview).mockReturnValue(false)
    openSharedAppLanding(payload('share2'))

    expect(useSharedAppLanding().value).toBeNull()
  })
})

describe('the Hub cover kept across sign-up', () => {
  const videoCover = { thumbnail_type: 'video', thumbnail_url: VIDEO_COVER }

  function leaveForSignUp(cover = videoCover) {
    graph.nodes = [generator]
    openSharedAppLanding(payload('share1', cover))
    saveLandingDraft()
    vi.mocked(isSignedOutPreview).mockReturnValue(false)
  }

  it('saves the cover with the draft', () => {
    leaveForSignUp()

    expect(
      JSON.parse(sessionStorage.getItem('Comfy.SharedAppLanding.Draft')!)
    ).toMatchObject({ shareId: 'share1', cover: videoCover })
  })

  it('shows the saved cover when the signed-in read has none', () => {
    leaveForSignUp()

    openSharedAppLanding(payload('share1'), { returningGuest: true })

    expect(useSharedAppLanding().value?.example).toEqual({
      kind: 'video',
      src: VIDEO_COVER
    })
  })

  it("prefers the read's own cover over the saved one", () => {
    leaveForSignUp()

    openSharedAppLanding(
      payload('share1', {
        thumbnail_type: 'image',
        thumbnail_url: IMAGE_COVER
      }),
      { returningGuest: true }
    )

    expect(useSharedAppLanding().value?.example).toEqual({
      kind: 'image',
      src: RESIZED_IMAGE_COVER
    })
  })

  it('ignores a cover saved for another share', () => {
    leaveForSignUp()

    openSharedAppLanding(payload('share2'), { returningGuest: true })

    expect(useSharedAppLanding().value?.example).toBeUndefined()
  })

  it('reads a cover a /lite visit saved with its draft', () => {
    sessionStorage.setItem(
      'Comfy.SharedAppLanding.Draft',
      JSON.stringify({ shareId: 'share1', values: {}, cover: videoCover })
    )
    vi.mocked(isSignedOutPreview).mockReturnValue(false)
    graph.nodes = [generator]

    openSharedAppLanding(payload('share1'), { returningGuest: true })

    expect(useSharedAppLanding().value?.example).toEqual({
      kind: 'video',
      src: VIDEO_COVER
    })
  })
})

describe('the draft kept across sign-up', () => {
  function promptWidget(node: LGraphNode) {
    return node.widgets?.find((widget) => widget.name === 'prompt')
  }

  function editPrompt(node: LGraphNode, value: string) {
    const widget = promptWidget(node)
    if (widget) widget.value = value
  }

  it.for([
    { shareId: 'share1', returningGuest: true, kept: true },
    { shareId: 'share1', returningGuest: false, kept: false },
    { shareId: 'share2', returningGuest: true, kept: false }
  ])(
    'restores the guest edit for $shareId when back from sign-up is $returningGuest: $kept',
    ({ shareId, returningGuest, kept }) => {
      const guestNode = makeNode(2, 'MiniMaxH3ImageToVideo', [prompt])
      graph.nodes = [guestNode]
      openSharedAppLanding(payload())
      editPrompt(guestNode, 'a glowing mouse')
      saveLandingDraft()

      vi.mocked(isSignedOutPreview).mockReturnValue(false)
      const signedInNode = makeNode(2, 'MiniMaxH3ImageToVideo', [prompt])
      graph.nodes = [signedInNode]
      openSharedAppLanding(payload(shareId), { returningGuest })

      expect(promptWidget(signedInNode)?.value).toBe(
        kept ? 'a glowing mouse' : 'a mouse'
      )
    }
  )

  it('restores the edit once', () => {
    const guestNode = makeNode(2, 'MiniMaxH3ImageToVideo', [prompt])
    graph.nodes = [guestNode]
    openSharedAppLanding(payload())
    editPrompt(guestNode, 'a glowing mouse')
    saveLandingDraft()
    vi.mocked(isSignedOutPreview).mockReturnValue(false)
    graph.nodes = [makeNode(2, 'MiniMaxH3ImageToVideo', [prompt])]
    openSharedAppLanding(payload(), { returningGuest: true })

    const again = makeNode(2, 'MiniMaxH3ImageToVideo', [prompt])
    graph.nodes = [again]
    openSharedAppLanding(payload(), { returningGuest: true })

    expect(promptWidget(again)?.value).toBe('a mouse')
  })

  it('opens the landing with the edit restored for a guest back from sign-up on a wide screen', () => {
    vi.stubGlobal('innerWidth', 1440)
    const guestNode = makeNode(2, 'MiniMaxH3ImageToVideo', [prompt])
    graph.nodes = [guestNode]
    openSharedAppLanding(payload())
    editPrompt(guestNode, 'a glowing mouse')
    saveLandingDraft()
    vi.mocked(isSignedOutPreview).mockReturnValue(false)
    vi.mocked(guestReturnPending).mockReturnValue(true)
    const signedInNode = makeNode(2, 'MiniMaxH3ImageToVideo', [prompt])
    graph.nodes = [signedInNode]

    expect(holdSplashForLanding()).toBe(true)
    expect(openSharedAppLanding(payload(), { returningGuest: true })).toBe(true)
    expect(useSharedAppLanding().value?.shareId).toBe('share1')
    expect(promptWidget(signedInNode)?.value).toBe('a glowing mouse')
  })
})

describe('the loading logo held for the landing', () => {
  it.for([
    { guest: true, returning: false, held: true },
    { guest: false, returning: true, held: true },
    { guest: false, returning: false, held: false }
  ])(
    'guest $guest, back from sign-up $returning: held $held',
    ({ guest, returning, held }) => {
      vi.mocked(isSignedOutPreview).mockReturnValue(guest)
      vi.mocked(guestReturnPending).mockReturnValue(returning)

      expect(holdSplashForLanding()).toBe(held)
      expect(splashHeldForLanding()).toBe(held)
    }
  )

  function addSplash() {
    const splash = document.createElement('div')
    splash.id = 'splash-loader'
    document.body.append(splash)
  }

  it('removes the logo and the hold on release after a hold', () => {
    addSplash()
    holdSplashForLanding()

    releaseSplash()

    expect(document.getElementById('splash-loader')).toBeNull()
    expect(splashHeldForLanding()).toBe(false)
  })

  it('leaves the logo in place on release when this boot did not hold it', () => {
    addSplash()
    vi.mocked(isSignedOutPreview).mockReturnValue(false)
    holdSplashForLanding()

    releaseSplash()

    expect(document.getElementById('splash-loader')).not.toBeNull()
  })
})
