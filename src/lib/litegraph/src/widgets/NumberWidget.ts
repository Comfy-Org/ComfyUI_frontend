import type { INumericWidget } from '@comfyorg/graph-model/widgets'
import {
  formatNumericWidgetValue,
  snapSteppedValue
} from '@/lib/litegraph/src/utils/numericWidget'
import { litegraph } from '@/lib/litegraph/src/litegraphInstance'
import { evaluateInput, getWidgetStep } from '@/lib/litegraph/src/utils/widget'
import { addDecimalSteps } from '@/utils/mathUtil'

import { BaseSteppedWidget } from './BaseSteppedWidget'
import type { WidgetEventOptions, WidgetValueOptions } from './BaseWidget'

export class NumberWidget
  extends BaseSteppedWidget<INumericWidget>
  implements INumericWidget
{
  private pendingDragSteps = 0

  override onPointerDown(): boolean {
    this.pendingDragSteps = 0
    return false
  }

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
    this.stepBy(1, options)
  }

  override decrementValue(options: WidgetEventOptions): void {
    this.stepBy(-1, options)
  }

  private stepBy(steps: number, options: WidgetEventOptions) {
    const step = getWidgetStep(this.options)
    const stepped = addDecimalSteps(Number(this.value), step, steps)
    this.setValue(snapSteppedValue(stepped, step, this.options), options)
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

    const delta = x < 40 ? -1 : x > width - 40 ? 1 : 0

    if (delta) {
      this.stepBy(delta, { e, node, canvas })
      return
    }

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

  override onDrag({ e, node, canvas }: WidgetEventOptions) {
    const width = this.width || node.width
    const x = e.canvasX - node.pos[0]
    const delta = x < 40 ? -1 : x > width - 40 ? 1 : 0

    if (delta && x > -3 && x < width + 3) return
    this.pendingDragSteps += e.deltaX
    const steps = Math.trunc(this.pendingDragSteps)
    if (!steps) return
    this.pendingDragSteps -= steps
    this.stepBy(steps, { e, node, canvas })
  }
}
