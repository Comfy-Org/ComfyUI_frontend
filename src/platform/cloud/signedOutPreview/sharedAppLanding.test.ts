import { LGraphEventMode } from '@comfyorg/graph-model/globalEnums'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { ComfyWorkflowJSON } from '@comfyorg/graph-model/workflowSchema'
import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { nextTick } from 'vue'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import type { CatalogShare } from '@/platform/cloud/signedOutPreview/shareExample'
import { fetchCatalogShare } from '@/platform/cloud/signedOutPreview/shareExample'
import { storeLandingDraft } from '@/platform/cloud/signedOutPreview/guestHandoff'
import {
  liteInputs,
  readShare
} from '@/platform/cloud/signedOutPreview/lite/liteLanding'
import { isSignedOutPreview } from '@/platform/cloud/signedOutPreview/signedOutPreview'
import {
  chooseLandingInputs,
  openSharedAppLanding,
  saveLandingDraft,
  useSharedAppLanding,
  whenLandingSettled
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

vi.mock(import('@/platform/cloud/signedOutPreview/shareExample'), () => ({
  fetchCatalogShare: vi.fn(async () => undefined)
}))

vi.mock(import('@/platform/cloud/signedOutPreview/signedOutPreview'), () => ({
  isSignedOutPreview: vi.fn(() => true)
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

const PILOT_GRAPH_ID = '33333333-3333-4333-8333-333333333333'

interface ShareSlot {
  name: string
  type: string
  label?: string
  widget?: { name: string }
}

interface ShareNode {
  id: number
  type: string
  mode: number
  inputs: ShareSlot[]
  widgets_values: unknown[]
}

const PILOT_NODES: ShareNode[] = [
  {
    id: 92,
    type: 'SaveVideo',
    mode: LGraphEventMode.ALWAYS,
    inputs: [
      { name: 'video', type: 'VIDEO' },
      {
        name: 'filename_prefix',
        type: 'STRING',
        widget: { name: 'filename_prefix' }
      },
      { name: 'format', type: 'COMBO', widget: { name: 'format' } },
      { name: 'codec', type: 'COMBO', widget: { name: 'codec' } }
    ],
    widgets_values: ['video/MiniMax_H3', 'auto', 'auto']
  },
  {
    id: 114,
    type: 'LoadImage',
    mode: LGraphEventMode.ALWAYS,
    inputs: [
      { name: 'image', type: 'COMBO', widget: { name: 'image' } },
      { name: 'upload', type: 'IMAGEUPLOAD', widget: { name: 'upload' } }
    ],
    widgets_values: ['7a83.png', 'image']
  },
  {
    id: 105,
    type: '4c314f31-ecda-4b08-ae98-faaba1bf613f',
    mode: LGraphEventMode.ALWAYS,
    inputs: [
      { name: 'first_frame', type: 'IMAGE' },
      { name: 'prompt', type: 'STRING', widget: { name: 'prompt' } },
      { name: 'width', type: 'INT', widget: { name: 'width' } },
      { name: 'height', type: 'INT', widget: { name: 'height' } },
      {
        name: 'value_1',
        type: 'FLOAT',
        label: 'duration',
        widget: { name: 'value_1' }
      }
    ],
    widgets_values: ['a mouse', 1344, 768, 5]
  },
  {
    id: 116,
    type: 'MarkdownNote',
    mode: LGraphEventMode.ALWAYS,
    inputs: [{ name: 'text', type: 'STRING', widget: { name: 'text' } }],
    widgets_values: ['## MiniMax H3']
  }
]

const PILOT_SHARE = {
  share_id: 'share1',
  name: 'Mouse to video',
  assets: [
    { name: 'mouse.png', preview_url: 'https://storage.example/b/7a83.png' }
  ],
  workflow_json: {
    id: PILOT_GRAPH_ID,
    nodes: PILOT_NODES,
    extra: { linearData: { inputs: [] } }
  }
}

const MULTILINE_WIDGETS = new Set(['105:prompt', '116:text'])
const EDITOR_WIDGET_TYPES: Record<string, string> = {
  STRING: 'text',
  INT: 'number',
  FLOAT: 'number',
  COMBO: 'combo',
  IMAGEUPLOAD: 'button'
}

function editorNode(node: ShareNode): LGraphNode {
  const slots = node.inputs.flatMap(({ widget, type, label }) =>
    widget ? [{ name: widget.name, type, label }] : []
  )
  return fromAny<LGraphNode, unknown>({
    id: node.id,
    type: node.type,
    mode: node.mode,
    widgets: slots.map(({ name, type, label }, index) => ({
      name,
      label,
      type: MULTILINE_WIDGETS.has(`${node.id}:${name}`)
        ? 'customtext'
        : EDITOR_WIDGET_TYPES[type],
      value: node.widgets_values[index],
      widgetId: `${PILOT_GRAPH_ID}:${node.id}:${name}`
    }))
  })
}

function payload(shareId = 'share1'): SharedWorkflowPayload {
  return {
    assets: [],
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
  vi.mocked(fetchCatalogShare).mockReset()
  vi.mocked(fetchCatalogShare).mockResolvedValue(undefined)
  useSharedAppLanding().value = null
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

  it("picks the lite page's inputs on the pilot share's workflow", () => {
    const want = [`${PILOT_GRAPH_ID}:105:prompt`, `${PILOT_GRAPH_ID}:114:image`]
    const share = readShare(PILOT_SHARE, 'share1')

    expect(share && liteInputs(share).map((input) => input.id)).toEqual(want)
    expect(
      chooseLandingInputs(PILOT_NODES.map(editorNode)).map(([id]) => id)
    ).toEqual(want)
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

describe('the catalog fill-in', () => {
  const catalog: CatalogShare = {
    title: 'MiniMax H3: Image to Video',
    description: 'Turn one picture into a six second video.',
    example: {
      kind: 'video',
      src: '/api/v1/catalog/media/media-1/version-1',
      still: '/api/v1/catalog/media/still-1/version-2'
    }
  }

  function deferredCatalog() {
    let answer: (value: CatalogShare | undefined) => void = () => {}
    vi.mocked(fetchCatalogShare).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      })
    )
    return (value: CatalogShare | undefined) => {
      answer(value)
      return new Promise((resolve) => setTimeout(resolve, 0))
    }
  }

  it('draws the share title and inputs first, then fills in the catalog title, description and example', async () => {
    graph.nodes = [generator]
    const answer = deferredCatalog()

    openSharedAppLanding(payload())

    expect(fetchCatalogShare).toHaveBeenCalledWith('share1')
    expect(useSharedAppLanding().value).toMatchObject({
      shareId: 'share1',
      title: 'Mouse to video',
      inputs: chooseLandingInputs([generator])
    })
    expect(useSharedAppLanding().value?.example).toBeUndefined()
    expect(useSharedAppLanding().value?.description).toBeUndefined()

    await answer(catalog)

    expect(useSharedAppLanding().value).toMatchObject({
      shareId: 'share1',
      title: 'MiniMax H3: Image to Video',
      description: 'Turn one picture into a six second video.',
      example: catalog.example
    })
  })

  it('keeps the share name when the catalog record has no title', async () => {
    graph.nodes = [generator]
    const answer = deferredCatalog()

    openSharedAppLanding(payload())
    await answer({ example: catalog.example })

    expect(useSharedAppLanding().value).toMatchObject({
      title: 'Mouse to video',
      example: catalog.example
    })
    expect(useSharedAppLanding().value?.description).toBeUndefined()
  })

  it('leaves the page as drawn when the catalog has nothing for the share', async () => {
    graph.nodes = [generator]
    const answer = deferredCatalog()

    openSharedAppLanding(payload())
    const drawn = { ...useSharedAppLanding().value }
    await answer(undefined)

    expect(useSharedAppLanding().value).toEqual(drawn)
  })

  it('fills in the landing a guest back from sign-up sees', async () => {
    vi.mocked(isSignedOutPreview).mockReturnValue(false)
    graph.nodes = [generator]
    const answer = deferredCatalog()

    openSharedAppLanding(payload('share1'), { returningGuest: true })
    await answer(catalog)

    expect(fetchCatalogShare).toHaveBeenCalledWith('share1')
    expect(useSharedAppLanding().value?.example).toEqual(catalog.example)
  })

  it.for([
    { title: 'closed', next: () => (useSharedAppLanding().value = null) },
    {
      title: 'moved to another share',
      next: () => openSharedAppLanding(payload('share2'))
    }
  ])(
    'ignores a late catalog answer once the landing is $title',
    async ({ next }) => {
      graph.nodes = [generator]
      const answer = deferredCatalog()
      openSharedAppLanding(payload('share1'))
      vi.mocked(fetchCatalogShare).mockResolvedValue(undefined)

      next()
      await answer(catalog)

      expect(useSharedAppLanding().value?.example).toBeUndefined()
    }
  )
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

  it('restores an edit the lite page kept before sign-up', () => {
    storeLandingDraft({
      shareId: 'share1',
      values: { [idOf(2, 'prompt')]: 'a mouse from the lite page' }
    })
    vi.mocked(isSignedOutPreview).mockReturnValue(false)
    const signedInNode = makeNode(2, 'MiniMaxH3ImageToVideo', [prompt])
    graph.nodes = [signedInNode]

    openSharedAppLanding(payload(), { returningGuest: true })

    expect(promptWidget(signedInNode)?.value).toBe('a mouse from the lite page')
  })

  it('opens the landing with the edit restored for a guest back from sign-up on a wide screen', () => {
    vi.stubGlobal('innerWidth', 1440)
    const guestNode = makeNode(2, 'MiniMaxH3ImageToVideo', [prompt])
    graph.nodes = [guestNode]
    openSharedAppLanding(payload())
    editPrompt(guestNode, 'a glowing mouse')
    saveLandingDraft()
    vi.mocked(isSignedOutPreview).mockReturnValue(false)
    const signedInNode = makeNode(2, 'MiniMaxH3ImageToVideo', [prompt])
    graph.nodes = [signedInNode]

    expect(openSharedAppLanding(payload(), { returningGuest: true })).toBe(true)
    expect(useSharedAppLanding().value?.shareId).toBe('share1')
    expect(promptWidget(signedInNode)?.value).toBe('a glowing mouse')
  })
})

describe('when the landing has settled', () => {
  const catalog: CatalogShare = {
    title: 'MiniMax H3: Image to Video',
    example: { kind: 'image', src: '/api/v1/catalog/media/media-1/version-1' }
  }

  function deferredCatalog() {
    let answer: (value: CatalogShare | undefined) => void = () => {}
    vi.mocked(fetchCatalogShare).mockReturnValue(
      new Promise((resolve) => {
        answer = resolve
      })
    )
    return answer
  }

  function landingPicture(): HTMLImageElement {
    const section = document.createElement('section')
    section.dataset.testid = 'shared-app-landing'
    const picture = document.createElement('img')
    Object.defineProperty(picture, 'complete', {
      configurable: true,
      value: false
    })
    section.append(picture)
    document.body.append(section)
    return picture
  }

  function finishLoading(picture: HTMLImageElement) {
    Object.defineProperty(picture, 'complete', {
      configurable: true,
      value: true
    })
    picture.dispatchEvent(new Event('load'))
  }

  function watchSettled() {
    const seen = { settled: false }
    void whenLandingSettled().then(() => {
      seen.settled = true
    })
    return seen
  }

  it('settles at once when no landing is open', async () => {
    await expect(whenLandingSettled()).resolves.toBeUndefined()
  })

  it('waits for the catalog answer before it settles', async () => {
    graph.nodes = [generator]
    const answer = deferredCatalog()
    openSharedAppLanding(payload())

    const seen = watchSettled()
    await vi.advanceTimersByTimeAsync(100)
    expect(seen.settled).toBe(false)

    answer(catalog)

    await vi.waitFor(() => expect(seen.settled).toBe(true))
    expect(useSharedAppLanding().value?.title).toBe(catalog.title)
  })

  it('waits for the pictures on the landing to load before it settles', async () => {
    graph.nodes = [generator]
    vi.mocked(fetchCatalogShare).mockResolvedValue(catalog)
    openSharedAppLanding(payload())
    const picture = landingPicture()

    const seen = watchSettled()
    await vi.advanceTimersByTimeAsync(100)
    expect(seen.settled).toBe(false)

    finishLoading(picture)

    await vi.waitFor(() => expect(seen.settled).toBe(true))
  })

  it('settles when a landing picture fails to load', async () => {
    graph.nodes = [generator]
    openSharedAppLanding(payload())
    const picture = landingPicture()

    const seen = watchSettled()
    await vi.advanceTimersByTimeAsync(100)
    Object.defineProperty(picture, 'complete', {
      configurable: true,
      value: true
    })
    picture.dispatchEvent(new Event('error'))

    await vi.waitFor(() => expect(seen.settled).toBe(true))
  })
})
