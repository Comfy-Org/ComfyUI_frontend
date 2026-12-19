import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type {
  IBaseWidget,
  IBoundingBoxWidget,
  IImageCropWidget,
  INumericWidget
} from '@comfyorg/graph-model/widgets'
import type { Bounds } from '@comfyorg/shared-frontend-utils/geometry'
import type {
  BoundingBoxInputSpec,
  InputSpec as InputSpecV2
} from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'
import type { ComfyWidgetConstructorV2 } from '@/types/widgetConstructor'

function isBoundingBoxLikeWidget(
  widget: IBaseWidget
): widget is IBoundingBoxWidget | IImageCropWidget {
  return widget.type === 'boundingbox' || widget.type === 'imagecrop'
}

function isNumericWidget(widget: IBaseWidget): widget is INumericWidget {
  return widget.type === 'number'
}

const BOUNDS_FIELDS: readonly (keyof Bounds)[] = ['x', 'y', 'width', 'height']

function isBounds(value: unknown): value is Bounds {
  if (typeof value !== 'object' || value === null) return false
  const record = value as Record<string, unknown>
  return BOUNDS_FIELDS.every((field) => typeof record[field] === 'number')
}

/**
 * Reads a box value that may arrive as JSON text (some writers, such as agent
 * edits or hand-written workflows, store the object as a string). Missing or
 * non-numeric fields keep their `fallback` value.
 */
function toBounds(value: unknown, fallback: Bounds): Bounds {
  if (isBounds(value)) return value
  let parsed: unknown = value
  if (typeof value === 'string') {
    try {
      parsed = JSON.parse(value)
    } catch {
      parsed = undefined
    }
  }
  const record =
    typeof parsed === 'object' && parsed !== null
      ? (parsed as Record<string, unknown>)
      : {}
  const bounds = { ...fallback }
  for (const field of BOUNDS_FIELDS) {
    const candidate = record[field]
    if (typeof candidate === 'number' && Number.isFinite(candidate))
      bounds[field] = candidate
  }
  return bounds
}

export const useBoundingBoxWidget = (): ComfyWidgetConstructorV2 => {
  return (
    node: LGraphNode,
    inputSpec: InputSpecV2
  ): IBoundingBoxWidget | IImageCropWidget => {
    const spec = inputSpec as BoundingBoxInputSpec
    const { name, component } = spec
    const defaultValue: Bounds = spec.default ?? {
      x: 0,
      y: 0,
      width: 512,
      height: 512
    }

    const widgetType = component === 'ImageCrop' ? 'imagecrop' : 'boundingbox'

    const fields = BOUNDS_FIELDS
    const subWidgets: INumericWidget[] = []

    function fieldValues(): Bounds {
      const bounds = { ...defaultValue }
      fields.forEach((field, i) => {
        const value = subWidgets.at(i)?.value
        if (typeof value === 'number') bounds[field] = value
      })
      return bounds
    }

    function readBounds(): Bounds {
      const bounds = toBounds(widget.value, fieldValues())
      if (bounds !== widget.value) widget.value = bounds
      return bounds
    }

    const rawWidget = node.addWidget(
      widgetType,
      name,
      { ...defaultValue },
      () => {
        const bounds = readBounds()
        for (let i = 0; i < fields.length; i++) {
          const field = fields[i]
          const subWidget = subWidgets.at(i)
          if (subWidget) {
            subWidget.value = bounds[field]
          }
        }
      },
      { hideInPanel: true }
    )

    if (!isBoundingBoxLikeWidget(rawWidget)) {
      throw new Error(`Unexpected widget type: ${rawWidget.type}`)
    }

    const widget = rawWidget

    for (const field of fields) {
      const subWidget = node.addWidget(
        'number',
        field,
        defaultValue[field],
        function (this: INumericWidget, v: number) {
          this.value = Math.round(v)
          readBounds()[field] = this.value
          widget.callback?.(widget.value)
        },
        {
          min: field === 'width' || field === 'height' ? 1 : 0,
          max: 8192,
          step: 10,
          step2: 1,
          precision: 0,
          serialize: false,
          surfaces: { canvas: 'shown', vueNode: 'never', panel: 'never' }
        }
      )

      if (!isNumericWidget(subWidget)) {
        throw new Error(`Unexpected widget type: ${subWidget.type}`)
      }

      subWidgets.push(subWidget)
    }

    widget.linkedWidgets = subWidgets

    return widget
  }
}
