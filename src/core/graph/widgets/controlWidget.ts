import type { WidgetValue } from '@comfyorg/graph-model/widgetValue'

export const CONTROL_OPTIONS = [
  'fixed',
  'increment',
  'decrement',
  'randomize',
] as const
export type ControlOptions = (typeof CONTROL_OPTIONS)[number]

/** Every control mode, including the combo-only `increment-wrap`. */
export type ValueControlMode = ControlOptions | 'increment-wrap'

export function isControlOption(value: unknown): value is ControlOptions {
  return CONTROL_OPTIONS.some((option) => option === value)
}

export function isValueControlMode(value: unknown): value is ValueControlMode {
  return isControlOption(value) || value === 'increment-wrap'
}

export function normalizeControlOption(val: WidgetValue): ValueControlMode {
  if (isValueControlMode(val)) return val
  return 'randomize'
}

export type SafeControlWidget = {
  value: ValueControlMode
  modes: ValueControlMode[]
  update: (value: WidgetValue) => void
}
