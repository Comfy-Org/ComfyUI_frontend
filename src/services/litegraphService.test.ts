import { cloneDeep } from 'es-toolkit'
import { afterEach, assert, beforeEach, describe, expect, it, vi } from 'vitest'

vi.mock(import('@/scripts/app'))

import { i18n, mergeCustomNodesI18n } from '@/i18n'
import { LiteGraph } from '@/lib/litegraph/src/litegraph'
import type { IContextMenuValue } from '@/lib/litegraph/src/litegraph'
import type { IBaseWidget } from '@comfyorg/graph-model/widgets'
import type { ComfyNodeDef as ComfyNodeDefV1 } from '@comfyorg/object-info-parser'
import { CANVAS_IMAGE_PREVIEW_WIDGET } from '@/core/graph/subgraph/preview/mediaPreviewName'
import { app } from '@/scripts/app'
import { useLitegraphService } from '@/services/litegraphService'
import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import { useWidgetStore } from '@/stores/widgetStore'
import {
  createMockCanvasRenderingContext2D,
  stubCanvasGetContext
} from '@/utils/__tests__/canvasTestUtils'

const enMessages = cloneDeep(i18n.global.getLocaleMessage('en'))
const zhMessages = cloneDeep(i18n.global.getLocaleMessage('zh'))

function createNodeDefV1(
  overrides: Partial<ComfyNodeDefV1> = {}
): ComfyNodeDefV1 {
  return {
    name: 'TestNode',
    display_name: 'Test Node',
    category: 'test',
    python_module: 'test',
    description: 'Test node',
    output: ['IMAGE'],
    output_is_list: [false],
    output_name: ['IMAGE'],
    output_node: false,
    input: { required: {} },
    ...overrides
  }
}

describe('useLitegraphService().registerNodeDef preview ownership', () => {
  it('opts generated nodes and their subclasses into default output previews', async () => {
    const nodeName = 'TestDefaultPreviewOwnership'
    await useLitegraphService().registerNodeDef(
      nodeName,
      createNodeDefV1({ name: nodeName })
    )
    const NodeType = LiteGraph.registered_node_types[nodeName]
    assert.exists(NodeType)
    class DerivedNode extends NodeType {}

    const node = LiteGraph.createNode(nodeName)
    assert.exists(node)
    const derived = new DerivedNode(nodeName)

    expect([node.hideOutputImages, derived.hideOutputImages]).toEqual([
      false,
      false
    ])
  })
})

describe('useLitegraphService().getCanvasCenter', () => {
  it('returns origin when canvas is not yet initialised', () => {
    app.canvas.ds.visible_area.set([10, 20, 200, 100])
    Reflect.set(app, 'rootGraphOrUndefined', undefined)

    const center = useLitegraphService().getCanvasCenter()

    expect(center).toEqual([0, 0])
  })

  it.for<{
    dpr: number
    visibleArea: [number, number, number, number]
    center: [number, number]
  }>([
    { dpr: 1, visibleArea: [10, 20, 200, 100], center: [110, 70] },
    { dpr: 2, visibleArea: [0, 0, 800, 600], center: [400, 300] }
  ])(
    'returns the CSS-pixel visible-area centre at DPR $dpr',
    ({ dpr, visibleArea, center }) => {
      app.canvas.dpr = dpr
      app.canvas.ds.visible_area.set(visibleArea)

      expect(useLitegraphService().getCanvasCenter()).toEqual(center)
    }
  )
})

describe('useLitegraphService().addNodeOnGraph', () => {
  const nodeName = 'TestAddNodeOnGraph'
  const nodeDef = createNodeDefV1({
    name: nodeName,
    display_name: 'Test Add Node On Graph'
  })

  let announced: string[]

  beforeEach(async () => {
    await useLitegraphService().registerNodeDef(nodeName, nodeDef)
    announced = []
    useExtensionStore().registerExtension({
      name: 'Test.AddNodeOnGraph',
      nodeCreated: (node) => void announced.push(node.title)
    })
  })

  it('adds the node to the root graph and announces it', () => {
    const rootGraph = app.rootGraph

    const node = useLitegraphService().addNodeOnGraph(nodeDef)

    expect(rootGraph.nodes).toContain(node)
    expect(announced).toEqual([nodeDef.display_name])
  })

  it('does not construct or announce a node when there is no destination graph', () => {
    Reflect.set(app, 'rootGraphOrUndefined', undefined)
    const createNode = vi.spyOn(LiteGraph, 'createNode')

    expect(useLitegraphService().addNodeOnGraph(nodeDef)).toBeNull()
    expect(createNode).not.toHaveBeenCalled()
    expect(announced).toEqual([])
  })
})

describe('useLitegraphService().registerNodeDef slot text', () => {
  const nodeName = 'TestBackendSlotText'

  const nodeDef: ComfyNodeDefV1 = {
    name: nodeName,
    display_name: 'Test Backend Slot Text',
    category: 'testing',
    python_module: 'nodes',
    description: '',
    input: {
      required: {
        seed: ['INT', { display_name: 'Live Seed Label', default: 0 }],
        mask: ['MASK', { display_name: 'Live Mask Label' }]
      }
    },
    output: ['LATENT'],
    output_name: ['Live Latent Name'],
    output_node: false
  }

  function mergeBundledSlotText(text: string | null) {
    i18n.global.mergeLocaleMessage('en', {
      nodeDefs: {
        [nodeName]: {
          inputs: { seed: { name: text }, mask: { name: text } },
          outputs: { 0: { name: text } }
        }
      }
    })
  }

  beforeEach(async () => {
    mergeBundledSlotText('stale bundled label')
    mergeCustomNodesI18n({
      en: {
        nodeDefs: {
          [nodeName]: {
            inputs: { mask: { name: 'Translated Mask Label' } }
          }
        }
      }
    })
    await useLitegraphService().registerNodeDef(nodeName, nodeDef)
  })

  afterEach(() => {
    mergeCustomNodesI18n({})
    i18n.global.setLocaleMessage('en', cloneDeep(enMessages))
  })

  it('labels widgets, sockets and outputs from the live backend', () => {
    const node = LiteGraph.createNode(nodeName)
    const localizedName = (name: string) =>
      node?.inputs.find((input) => input.name === name)?.localized_name
    const mask = node?.inputs.find((input) => input.name === 'mask')

    expect(node?.widgets?.[0]?.label).toBe('Live Seed Label')
    expect(localizedName('seed')).toBe('Live Seed Label')
    expect(mask?.label || mask?.localized_name || mask?.name).toBe(
      'Translated Mask Label'
    )
    expect(node?.outputs[0]?.localized_name).toBe('Live Latent Name')
  })
})

describe('useLitegraphService().registerNodeDef slot text (non-en)', () => {
  const nodeName = 'TestNonEnSlotText'

  const nodeDef: ComfyNodeDefV1 = {
    name: nodeName,
    display_name: 'Test Non En Slot Text',
    category: 'testing',
    python_module: 'nodes',
    description: '',
    input: {
      required: {
        seed: ['INT', { display_name: 'Live Seed Label', default: 0 }],
        mask: ['MASK', { display_name: 'Live Mask Label' }]
      }
    },
    output: ['LATENT'],
    output_name: ['Live Latent Name'],
    output_node: false
  }

  beforeEach(async () => {
    i18n.global.mergeLocaleMessage('en', {
      nodeDefs: {
        [nodeName]: {
          inputs: { seed: { name: 'stale en snapshot' } },
          outputs: { 0: { name: 'stale en snapshot' } }
        }
      }
    })
    i18n.global.mergeLocaleMessage('zh', {
      nodeDefs: { [nodeName]: { inputs: { mask: { name: '翻译遮罩' } } } }
    })
    i18n.global.locale.value = 'zh'
    await useLitegraphService().registerNodeDef(nodeName, nodeDef)
  })

  afterEach(() => {
    i18n.global.locale.value = 'en'
    i18n.global.setLocaleMessage('zh', cloneDeep(zhMessages))
    i18n.global.setLocaleMessage('en', cloneDeep(enMessages))
  })

  it('prefers the translation over the live backend value', () => {
    const node = LiteGraph.createNode(nodeName)
    const mask = node?.inputs.find((input) => input.name === 'mask')

    expect(mask?.localized_name).toBe('翻译遮罩')
  })

  it('falls back to the live backend value, not the en snapshot', () => {
    const node = LiteGraph.createNode(nodeName)
    const seed = node?.inputs.find((input) => input.name === 'seed')

    expect(node?.widgets?.[0]?.label).toBe('Live Seed Label')
    expect(seed?.localized_name).toBe('Live Seed Label')
    expect(node?.outputs[0]?.localized_name).toBe('Live Latent Name')
  })
})

describe('useLitegraphService().registerNodeDef custom widget metadata', () => {
  const nodeName = 'TestFrozenCustomWidget'
  const widgetType = 'FROZEN_CUSTOM_WIDGET'
  let retainedWidget: IBaseWidget

  beforeEach(async () => {
    useWidgetStore().registerCustomWidgets({
      [widgetType]: (node, inputName) => {
        retainedWidget = Object.preventExtensions({
          name: inputName,
          type: 'legacy_test',
          value: 0,
          options: {},
          y: 0
        })
        node.widgets ??= []
        node.widgets.push(retainedWidget)
        return retainedWidget
      }
    })
    await useLitegraphService().registerNodeDef(nodeName, {
      name: nodeName,
      display_name: 'Test Frozen Custom Widget',
      category: 'testing',
      python_module: 'nodes',
      description: '',
      input: {
        required: {
          custom: [
            widgetType,
            {
              display_name: 'Live Custom Label',
              default: 0,
              advanced: true,
              hidden: true
            }
          ]
        }
      },
      output: [],
      output_name: [],
      output_node: false
    })
  })

  it('applies metadata to the concrete widget stored on the node', () => {
    const node = LiteGraph.createNode(nodeName)
    const widget = node?.widgets?.[0]

    expect(widget).not.toBe(retainedWidget)
    expect(widget?.label).toBe('Live Custom Label')
    expect(widget?.options.advanced).toBe(true)
    expect(widget?.options.hidden).toBe(true)
    expect(widget?.hidden).toBe(true)
  })
})

describe('canvas image context menu', () => {
  it.for([
    { state: 'selected', imageIndex: 0, overIndex: null },
    { state: 'hovered', imageIndex: null, overIndex: 0 }
  ])(
    'offers image actions for the $state image at index zero',
    async (state) => {
      const nodeName = 'TestFirstImageMenu'
      await useLitegraphService().registerNodeDef(
        nodeName,
        createNodeDefV1({ name: nodeName })
      )
      const node = LiteGraph.createNode(nodeName)
      assert.exists(node)
      const image = document.createElement('img')
      image.src = 'http://localhost/view?filename=first.png'
      node.imgs = [image]
      node.imageIndex = state.imageIndex
      node.overIndex = state.overIndex
      const options: (IContextMenuValue | null)[] = []

      node.getExtraMenuOptions?.(app.canvas, options)

      expect(options).toEqual(
        expect.arrayContaining([
          expect.objectContaining({ content: 'Open Image' }),
          expect.objectContaining({ content: 'Copy Image' }),
          expect.objectContaining({ content: 'Save Image' })
        ])
      )
    }
  )
  it('offers the preview display choices in the canvas menu', async () => {
    const nodeName = 'TestPreviewDisplayMenu'
    await useLitegraphService().registerNodeDef(
      nodeName,
      createNodeDefV1({ name: nodeName })
    )
    const node = LiteGraph.createNode(nodeName)
    assert.exists(node)
    node.widgets ??= []
    node.widgets.push({
      name: CANVAS_IMAGE_PREVIEW_WIDGET,
      type: 'custom',
      value: undefined,
      options: {},
      y: 0
    })
    const options: (IContextMenuValue | null)[] = []

    node.getExtraMenuOptions?.(app.canvas, options)

    expect(
      options
        .map((option) => option?.content)
        .filter((content) => content?.includes('Preview'))
    ).toEqual(['Show Preview Zone', 'Hide Preview'])
  })
})

describe('canvas Copy Image action', () => {
  it('preserves original bounds when clipboard requires PNG conversion', async () => {
    const nodeName = 'TestOriginalImageCopy'
    await useLitegraphService().registerNodeDef(
      nodeName,
      createNodeDefV1({ name: nodeName })
    )
    const node = LiteGraph.createNode(nodeName)
    assert.exists(node)
    const display = document.createElement('img')
    display.src = 'blob:display-copy'
    display.dataset.fullSrc = 'http://localhost/view?filename=original.webp'
    display.width = 1024
    display.height = 512
    node.imgs = [display]
    node.imageIndex = 0
    const original = document.createElement('img')
    original.width = 4096
    original.height = 2048
    vi.spyOn(original, 'decode').mockResolvedValue(undefined)
    vi.stubGlobal('createImageBitmap', undefined)
    vi.spyOn(globalThis, 'Image').mockImplementation(function () {
      return original
    })
    const context = createMockCanvasRenderingContext2D()
    stubCanvasGetContext(context)
    let bounds: number[] = []
    const png = new Blob(['original pixels'], { type: 'image/png' })
    vi.spyOn(HTMLCanvasElement.prototype, 'toBlob').mockImplementation(
      function (this: HTMLCanvasElement, callback) {
        bounds = [this.width, this.height]
        callback(png)
      }
    )
    vi.mocked(fetch).mockResolvedValue(
      new Response(new Blob(['original'], { type: 'image/webp' }))
    )
    const write = vi
      .spyOn(navigator.clipboard, 'write')
      .mockResolvedValue(undefined)
    const options: (IContextMenuValue | null)[] = []
    node.getExtraMenuOptions?.(app.canvas, options)
    const copy = options.find((option) => option?.content === 'Copy Image')
    assert.exists(copy?.callback)

    await copy.callback.call(document.createElement('div'))

    expect(fetch).toHaveBeenCalledWith(
      new URL('http://localhost/view?filename=original.webp')
    )
    expect(bounds).toEqual([4096, 2048])
    expect(write).toHaveBeenCalledOnce()
    const copied = await write.mock.calls[0][0][0].getType('image/png')
    expect(await copied.text()).toBe('original pixels')
  })
})

describe('automatic value control opt-out for custom nodes', () => {
  it('keeps the seed and other widget values when a workflow reloads', async () => {
    const nodeName = 'TestCustomNodeWithoutValueControl'
    await useLitegraphService().registerNodeDef(
      nodeName,
      createNodeDefV1({
        name: nodeName,
        python_module: 'custom_nodes.test',
        input: {
          required: {
            seed: ['INT', { default: 0, control_after_generate: false }],
            steps: ['INT', { default: 20 }]
          }
        }
      })
    )
    const node = LiteGraph.createNode(nodeName)!
    expect(node.widgets?.map(({ name }) => name)).toEqual(['seed', 'steps'])
    node.widgets![0].value = 12345
    node.widgets![1].value = 30

    const saved = node.serialize()
    expect(saved.widgets_values).toEqual([12345, 30])

    const reloaded = LiteGraph.createNode(nodeName)!
    reloaded.configure(saved)
    expect(reloaded.widgets?.map(({ name, value }) => [name, value])).toEqual([
      ['seed', 12345],
      ['steps', 30]
    ])
  })
})

describe('addInputs ordering with forceInput', () => {
  it('preserves declaration order when forceInput is in the middle', async () => {
    const nodeDef = createNodeDefV1({
      name: 'ForceInputMiddle',
      input: {
        required: {
          seed: ['INT', { default: 0 }],
          image: ['IMAGE', {}],
          steps: ['INT', { default: 20 }]
        }
      },
      input_order: { required: ['seed', 'image', 'steps'] }
    })

    await useLitegraphService().registerNodeDef('ForceInputMiddle', nodeDef)
    const node = LiteGraph.createNode('ForceInputMiddle')!

    expect(node.inputs.map((input) => input.name)).toEqual([
      'seed',
      'image',
      'steps'
    ])
  })

  it('preserves order with forceInput INT between widget inputs', async () => {
    const nodeDef = createNodeDefV1({
      name: 'ForceInputBetween',
      input: {
        required: {
          cfg: ['FLOAT', { default: 7 }],
          forced_seed: ['INT', { default: 0, forceInput: true }],
          steps: ['INT', { default: 20 }]
        }
      },
      input_order: { required: ['cfg', 'forced_seed', 'steps'] }
    })

    await useLitegraphService().registerNodeDef('ForceInputBetween', nodeDef)
    const node = LiteGraph.createNode('ForceInputBetween')!

    expect(node.inputs.map((input) => input.name)).toEqual([
      'cfg',
      'forced_seed',
      'steps'
    ])
  })

  it('preserves order with multiple interspersed forceInput inputs', async () => {
    const nodeDef = createNodeDefV1({
      name: 'MultiForceInput',
      input: {
        required: {
          width: ['INT', { default: 512 }],
          model: ['MODEL', {}],
          height: ['INT', { default: 512 }],
          clip: ['CLIP', {}],
          steps: ['INT', { default: 20 }]
        }
      },
      input_order: {
        required: ['width', 'model', 'height', 'clip', 'steps']
      }
    })

    await useLitegraphService().registerNodeDef('MultiForceInput', nodeDef)
    const node = LiteGraph.createNode('MultiForceInput')!

    expect(node.inputs.map((input) => input.name)).toEqual([
      'width',
      'model',
      'height',
      'clip',
      'steps'
    ])
  })

  it('keeps all-widget input order unchanged', async () => {
    const nodeDef = createNodeDefV1({
      name: 'AllWidgets',
      input: {
        required: {
          seed: ['INT', { default: 0 }],
          cfg: ['FLOAT', { default: 7 }],
          steps: ['INT', { default: 20 }]
        }
      },
      input_order: { required: ['seed', 'cfg', 'steps'] }
    })

    await useLitegraphService().registerNodeDef('AllWidgets', nodeDef)
    const node = LiteGraph.createNode('AllWidgets')!

    expect(node.inputs.map((input) => input.name)).toEqual([
      'seed',
      'cfg',
      'steps'
    ])
  })

  it('keeps all-socket input order unchanged', async () => {
    const nodeDef = createNodeDefV1({
      name: 'AllSockets',
      input: {
        required: {
          model: ['MODEL', {}],
          clip: ['CLIP', {}],
          vae: ['VAE', {}]
        }
      },
      input_order: { required: ['model', 'clip', 'vae'] }
    })

    await useLitegraphService().registerNodeDef('AllSockets', nodeDef)
    const node = LiteGraph.createNode('AllSockets')!

    expect(node.inputs.map((input) => input.name)).toEqual([
      'model',
      'clip',
      'vae'
    ])
  })
})
