import { clamp } from 'es-toolkit/compat'

import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { INumericWidget } from '@comfyorg/graph-model/widgets'
import { useSettingStore } from '@/platform/settings/settingStore'
import { isFloatInputSpec } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'
import type { InputSpec } from '@comfyorg/object-info-parser/schemas/nodeDefSchemaV2'
import type { ComfyWidgetConstructorV2 } from '@/types/widgetConstructor'
import { addValueControlWidget } from '@/core/graph/widgets/valueControlWidgets'
import { decimalPlaces } from '@/lib/litegraph/src/utils/widget'
import { transformInputSpecV2ToV1 } from '@comfyorg/object-info-parser/migration'

function onFloatValueChange(this: INumericWidget, v: number | null) {
  this.value = clamp(
    roundToOption(Number(v), this.options),
    this.options.min ?? -Infinity,
    this.options.max ?? Infinity
  )
}

function roundToOption(v: number, options: INumericWidget['options']) {
  const { round } = options
  if (!round) return v
  const precision =
    options.precision ?? Math.max(0, -Math.floor(Math.log10(round)))
  return Number((Math.round(v / round) * round).toFixed(precision))
}

export const _for_testing = {
  onFloatValueChange
}

export const useFloatWidget = () => {
  const widgetConstructor: ComfyWidgetConstructorV2 = (
    node: LGraphNode,
    inputSpec: InputSpec
  ) => {
    if (!isFloatInputSpec(inputSpec)) {
      throw new Error(`Invalid input data: ${inputSpec}`)
    }

    const settingStore = useSettingStore()
    const sliderEnabled = !settingStore.get('Comfy.DisableSliders')

    const display_type = inputSpec.display
    const widgetType =
      display_type == 'gradientslider'
        ? 'gradientslider'
        : sliderEnabled && display_type == 'slider'
          ? 'slider'
          : display_type == 'knob'
            ? 'knob'
            : 'number'

    const step = inputSpec.step ?? 0.5
    const declaredRound =
      typeof inputSpec.round === 'number' && inputSpec.round > 0
        ? inputSpec.round
        : undefined
    const precision =
      settingStore.get('Comfy.FloatRoundingPrecision') ||
      (declaredRound === undefined
        ? Math.max(0, -Math.floor(Math.log10(step)))
        : decimalPlaces(declaredRound))
    const enableRounding = !settingStore.get('Comfy.DisableFloatRounding')

    /** Assertion {@link inputSpec.default} */
    const defaultValue = (inputSpec.default as number | undefined) ?? 0
    const widget = node.addWidget(
      widgetType,
      inputSpec.name,
      defaultValue,
      onFloatValueChange,
      {
        min: inputSpec.min ?? 0,
        max: inputSpec.max ?? 2048,
        round:
          enableRounding && precision && !inputSpec.round
            ? Math.pow(10, -precision)
            : (inputSpec.round as number),
        /** @deprecated Use step2 instead. The 10x value is a legacy implementation. */
        step: step * 10.0,
        step2: step,
        precision,
        ...(inputSpec.gradient_stops
          ? { gradient_stops: inputSpec.gradient_stops }
          : {})
      }
    )

    if (inputSpec.control_after_generate) {
      const controlWidget = addValueControlWidget(
        node,
        widget,
        'fixed',
        undefined,
        undefined,
        transformInputSpecV2ToV1(inputSpec)
      )
      widget.linkedWidgets = [controlWidget]
    }

    return widget
  }

  return widgetConstructor
}
