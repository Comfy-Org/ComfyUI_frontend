import type { INumericWidget } from '@comfyorg/graph-model/widgets'
import { formatNumericWidgetValue } from '@/lib/litegraph/src/utils/numericWidget'
import { litegraph } from '@/lib/litegraph/src/litegraphInstance'
import { evaluateInput, getWidgetStep } from '@/lib/litegraph/src/utils/widget'
import { addDecimalSteps } from '@/utils/decimalStep'

import { BaseSteppedWidget } from './BaseSteppedWidget'
import type { WidgetEventOptions, WidgetValueOptions } from './BaseWidget'

export class NumberWidget
  extends BaseSteppedWidget<INumericWidget>
  implements INumericWidget
{
  override get _displayValue() {
    if (this.computedDisabled) return ''
    return formatNumericWidgetValue(this.value, this.options.precision, {
      trimZeros: litegraph().trimNumericTrailingZeros
    })
  }

  override canIncrement(): boolean {
    const { max } = this.options
    return max == null || this.value < max
  }

  override canDecrement(): boolean {
    const { min } = this.options
    return min == null || this.value > min
  }

  override incrementValue(options: WidgetEventOptions): void {
    this.setValue(
      addDecimalSteps(this.value, getWidgetStep(this.options), 1),
      options
    )
  }

  override decrementValue(options: WidgetEventOptions): void {
    this.setValue(
      addDecimalSteps(Number(this.value), getWidgetStep(this.options), -1),
      options
    )
  }

  override setValue(value: number, options?: WidgetValueOptions) {
    let newValue = value
    if (this.options.min != null && newValue < this.options.min) {
      newValue = this.options.min
    }
    if (this.options.max != null && newValue > this.options.max) {
      newValue = this.options.max
    }
    super.setValue(newValue, options)
  }

  override onClick({ e, node, canvas }: WidgetEventOptions) {
    const x = e.canvasX - node.pos[0]
    const width = this.width || node.size[0]

    // Determine if clicked on left/right arrows
    const delta = x < 40 ? -1 : x > width - 40 ? 1 : 0

    if (delta) {
      // Handle left/right arrow clicks
      this.setValue(
        addDecimalSteps(this.value, getWidgetStep(this.options), delta),
        { e, node, canvas }
      )
      return
    }

    // Handle center click - show prompt
    canvas.prompt(
      'Value',
      this.value,
      (v: string) => {
        const parsed = evaluateInput(v)
        if (parsed !== undefined) this.setValue(parsed, { e, node, canvas })
      },
      e
    )
  }

  /**
   * Handles drag events for the number widget
   * @param options The options for handling the drag event
   */
  override onDrag({ e, node, canvas }: WidgetEventOptions) {
    const width = this.width || node.width
    const x = e.canvasX - node.pos[0]
    const delta = x < 40 ? -1 : x > width - 40 ? 1 : 0

    if (delta && x > -3 && x < width + 3) return
    this.setValue(
      addDecimalSteps(this.value, getWidgetStep(this.options), e.deltaX),
      { e, node, canvas }
    )
  }
}
