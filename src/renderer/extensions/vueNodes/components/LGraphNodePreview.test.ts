import type { WidgetId } from '@comfyorg/graph-model/widgetId'
import type { ComfyNodeDef as ComfyNodeDefV2 } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'
import { render, screen } from '@testing-library/vue'
import { fromPartial } from '@total-typescript/shoehorn'
import { getActivePinia } from 'pinia'
import { assert, beforeEach, describe, expect, it, vi } from 'vitest'
import { computed } from 'vue'

import LGraphNodePreview from '@/renderer/extensions/vueNodes/components/LGraphNodePreview.vue'
import type { WidgetGridItem } from '@/renderer/extensions/vueNodes/types/widgetGrid'
import { useWidgetStore } from '@/stores/widgetStore'
import { useWidgetValueStore } from '@/stores/widgetValueStore'
import type { WidgetValueBinding } from '@/utils/widgetBinding'

const WidgetGridProbe = {
  props: ['processedWidgets'],
  setup(props: { processedWidgets?: WidgetGridItem[] }) {
    const widgets = computed(() =>
      (props.processedWidgets ?? []).map((widget) => ({
        widgetId: widget.widgetId,
        name: widget.name,
        value: widget.value,
        options: {
          values:
            widget.widgetId &&
            useWidgetValueStore().getWidget(widget.widgetId)?.options.values,
        },
      })),
    )
    return { widgets }
  },
  template:
    '<div data-testid="node-data">{{ JSON.stringify({ widgets }) }}</div>',
}

interface ProbedWidget {
  widgetId?: WidgetId
  name: string
  value?: unknown
  options?: { values?: string[] }
}

const nodeDef = fromPartial<ComfyNodeDefV2>({
  name: 'CheckpointLoaderSimple',
  display_name: 'Load Checkpoint',
  inputs: {
    ckpt_name: { type: 'COMBO', options: ['a.safetensors', 'b.safetensors'] },
  },
  outputs: [],
})

function renderPreview(
  def: ComfyNodeDefV2,
  props: { widgetValues?: readonly WidgetValueBinding[] } = {},
) {
  const result = render(LGraphNodePreview, {
    props: { nodeDef: def, ...props },
    global: {
      plugins: [getActivePinia()!],
      stubs: {
        NodeHeader: true,
        NodeSlots: true,
        WidgetGrid: WidgetGridProbe,
      },
    },
  })
  const nodeData: { widgets?: ProbedWidget[] } = JSON.parse(
    screen.getByTestId('node-data').textContent,
  )
  return { ...result, widgets: nodeData.widgets ?? [] }
}

function renderedWidgets(
  def: ComfyNodeDefV2,
  props: { widgetValues?: readonly WidgetValueBinding[] } = {},
) {
  return renderPreview(def, props).widgets
}

function renderedComboWidget(
  props: { widgetValues?: readonly WidgetValueBinding[] } = {},
) {
  return renderedWidgets(nodeDef, props).find((w) => w.name === 'ckpt_name')
}

beforeEach(() => {
  vi.mocked(useWidgetStore().inputIsWidget).mockReturnValue(true)
})

describe('LGraphNodePreview', () => {
  it('renders slot records without registering a graph node', () => {
    vi.mocked(useWidgetStore().inputIsWidget).mockReturnValue(false)

    render(LGraphNodePreview, {
      props: {
        nodeDef: fromPartial<ComfyNodeDefV2>({
          name: 'Preview',
          inputs: { image: { type: 'IMAGE' } },
          outputs: [{ name: 'result', type: 'IMAGE' }],
        }),
      },
      global: {
        plugins: [getActivePinia()!],
        stubs: {
          NodeHeader: true,
          InputSlot: {
            props: ['slotData', 'index'],
            template:
              '<div data-testid="preview-input">{{ slotData.name }}:{{ index }}</div>',
          },
          OutputSlot: {
            props: ['slotData', 'index'],
            template:
              '<div data-testid="preview-output">{{ slotData.name }}:{{ index }}</div>',
          },
        },
      },
    })

    expect(screen.getByTestId('preview-input')).toHaveTextContent('image:0')
    expect(screen.getByTestId('preview-output')).toHaveTextContent('result:0')
  })

  it('does not synchronize preview geometry with the canvas layout', () => {
    render(LGraphNodePreview, {
      props: { nodeDef },
      global: {
        plugins: [getActivePinia()!],
        stubs: {
          NodeHeader: true,
          NodeSlots: {
            props: ['syncLayout'],
            template:
              '<div data-testid="preview-slots" :data-sync-layout="syncLayout" />',
          },
          WidgetGrid: {
            props: ['syncLayout'],
            template:
              '<div data-testid="preview-widgets" :data-sync-layout="syncLayout" />',
          },
        },
      },
    })

    expect(screen.getByTestId('preview-slots')).toHaveAttribute(
      'data-sync-layout',
      'false',
    )
    expect(screen.getByTestId('preview-widgets')).toHaveAttribute(
      'data-sync-layout',
      'false',
    )
  })

  it('leads the combo options with the provided widget value', () => {
    const widget = renderedComboWidget({
      widgetValues: [
        { selector: 'ckpt_name', value: 'sd_xl_base_1.0.safetensors' },
      ],
    })

    expect(widget?.options?.values).toEqual([
      'sd_xl_base_1.0.safetensors',
      'a.safetensors',
      'b.safetensors',
    ])
  })

  it('previews a pattern-bound value only on the first matching widget', () => {
    const widgets = renderedWidgets(
      fromPartial<ComfyNodeDefV2>({
        name: 'MultiModel',
        inputs: {
          strength: { type: 'FLOAT', default: 0.5 },
          model_a: { type: 'COMBO', options: ['A.safetensors'] },
          model_b: { type: 'COMBO', options: ['B.safetensors'] },
        },
      }),
      {
        widgetValues: [{ selector: /^model_/, value: 'C.safetensors' }],
      },
    )

    expect(widgets.map(({ name, value }) => ({ name, value }))).toEqual([
      { name: 'strength', value: 0.5 },
      { name: 'model_a', value: 'C.safetensors' },
      { name: 'model_b', value: 'B.safetensors' },
    ])
  })

  it('keeps the combo options untouched when no value is provided', () => {
    const widget = renderedComboWidget()

    expect(widget?.options?.values).toEqual(['a.safetensors', 'b.safetensors'])
  })

  it('leads with an explicitly empty provided value', () => {
    const widget = renderedComboWidget({
      widgetValues: [{ selector: 'ckpt_name', value: '' }],
    })

    expect(widget?.value).toBe('')
    expect(widget?.options?.values).toEqual([
      '',
      'a.safetensors',
      'b.safetensors',
    ])
  })

  it('uses the input default when defined and empty string otherwise', () => {
    const widgets = renderedWidgets(
      fromPartial<ComfyNodeDefV2>({
        name: 'TestNode',
        inputs: {
          steps: { type: 'INT', default: 20 },
          text: { type: 'STRING' },
        },
        outputs: [],
      }),
    )

    expect(widgets.find((w) => w.name === 'steps')?.value).toBe(20)
    expect(widgets.find((w) => w.name === 'text')?.value).toBe('')
  })

  it('removes its widgets from the widget value store on unmount', () => {
    const {
      unmount,
      widgets: [widget],
    } = renderPreview(nodeDef)
    assert.exists(widget.widgetId)
    expect(useWidgetValueStore().getWidget(widget.widgetId)).toMatchObject({
      name: 'ckpt_name',
    })

    unmount()

    expect(useWidgetValueStore().getWidget(widget.widgetId)).toBeUndefined()
  })

  it('hides advanced widgets in previews', () => {
    const widgets = renderedWidgets(
      fromPartial<ComfyNodeDefV2>({
        name: 'TestNode',
        inputs: {
          prompt: { type: 'STRING' },
          sampler: { type: 'STRING', advanced: true },
        },
        outputs: [],
      }),
    )

    expect(widgets.map((widget) => widget.name)).toEqual(['prompt'])
  })
})
