export type WidgetValue = string | number | boolean | object | undefined | null

/** Whether a widget is a value widget: not a button, and serialized. */
export function holdsWidgetValue(widget: {
  type?: string
  serialize?: boolean
}): boolean {
  return widget.type !== 'button' && widget.serialize !== false
}
