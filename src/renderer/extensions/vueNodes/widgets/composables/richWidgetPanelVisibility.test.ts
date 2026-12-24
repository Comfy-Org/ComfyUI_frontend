import {
  deriveWidgetVisibility,
  isWidgetVisibleOnSurface,
} from '@comfyorg/graph-model/widgetVisibility'
import { LGraphNode } from '@comfyorg/litegraph/litegraph'
import type { InputSpec as InputSpecV2 } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'
import { describe, expect, it } from 'vitest'

import type { ComfyWidgetConstructorV2 } from '@/types/widgetConstructor'

import { useBoundingBoxWidget } from './useBoundingBoxWidget'
import { useCompositorWidget } from './useCompositorWidget'
import { useCurveWidget } from './useCurveWidget'
import { useImageCompareWidget } from './useImageCompareWidget'
import { usePainterWidget } from './usePainterWidget'

const view = { showAdvanced: true }

describe('rich widget panel visibility', () => {
  it.for<{
    widgetType: string
    construct: ComfyWidgetConstructorV2
    inputSpec: InputSpecV2
  }>([
    {
      widgetType: 'imagecrop',
      construct: useBoundingBoxWidget(),
      inputSpec: { type: 'BOUNDING_BOX', name: 'crop', component: 'ImageCrop' },
    },
    {
      widgetType: 'boundingbox',
      construct: useBoundingBoxWidget(),
      inputSpec: { type: 'BOUNDING_BOX', name: 'bbox' },
    },
    {
      widgetType: 'curve',
      construct: useCurveWidget(),
      inputSpec: { type: 'CURVE', name: 'curve' },
    },
    {
      widgetType: 'painter',
      construct: usePainterWidget(),
      inputSpec: { type: 'PAINTER', name: 'mask' },
    },
    {
      widgetType: 'compositor',
      construct: useCompositorWidget(),
      inputSpec: { type: 'COMPOSITOR', name: 'layers' },
    },
    {
      widgetType: 'imagecompare',
      construct: useImageCompareWidget(),
      inputSpec: { type: 'IMAGECOMPARE', name: 'compare' },
    },
  ])(
    'renders $widgetType on the node body but not in the properties panel',
    ({ widgetType, construct, inputSpec }) => {
      const node = new LGraphNode('RichWidgetNode')

      const widget = construct(node, inputSpec)
      const visibility = widget.visibility ?? deriveWidgetVisibility(widget)

      expect(widget.type).toBe(widgetType)
      expect(isWidgetVisibleOnSurface(visibility, 'vueNode', view)).toBe(true)
      expect(isWidgetVisibleOnSurface(visibility, 'panel', view)).toBe(false)
    },
  )
})
