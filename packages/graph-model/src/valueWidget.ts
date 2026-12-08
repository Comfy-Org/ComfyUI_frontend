/** Whether a widget carries a value: buttons and widgets that are not serialized do not. */
export function holdsWidgetValue(widget: {
  type?: string
  serialize?: boolean
}): boolean {
  return widget.type !== 'button' && widget.serialize !== false
}
