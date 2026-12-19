import type { Locator } from '@playwright/test'

import { TestIds } from '@e2e/fixtures/selectors'

/** Where a canvas-drawn Nodes 2.0 widget takes input: its hit area, else its canvas. */
export function legacyWidgetRow(node: Locator, widgetName: string): Locator {
  const widget = node.locator(
    `[data-widget-name=${JSON.stringify(widgetName)}]`
  )
  return widget
    .getByTestId(TestIds.widgets.legacyHitArea)
    .or(widget.getByTestId(TestIds.widgets.legacyCanvas))
    .first()
}
