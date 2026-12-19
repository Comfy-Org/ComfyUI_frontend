import type { Locator, Page } from '@playwright/test'

import type { ComfyPageCore } from '@e2e/fixtures/comfyPageCore'
import { TestIds } from '@e2e/fixtures/selectors'
import { WidgetSelectDefaultFixture } from '@e2e/fixtures/components/WidgetSelectDefault'
import { WidgetSelectDropdownFixture } from '@e2e/fixtures/components/WidgetSelectDropdown'

type ComfyPageHost = ComfyPageCore & {
  readonly appMode: {
    readonly linearWidgets: Locator
    readonly runButton: Locator
  }
}

/**
 * Helper for interacting with widgets rendered in app mode (linear view).
 *
 * Widgets are located by `nodeId:widgetName` suffix against the
 * `data-widget-key` attribute, which carries the canonical
 * `graphId:nodeId:widgetName` WidgetEntityId.
 */
export class AppModeWidgetHelper {
  constructor(private readonly comfyPage: ComfyPageHost) {}

  private get page(): Page {
    return this.comfyPage.page
  }

  private get container(): Locator {
    return this.comfyPage.appMode.linearWidgets
  }

  /** Get a widget item container by its `nodeId:widgetName` suffix. */
  getWidgetItem(key: string): Locator {
    return this.container.locator(`[data-widget-key$=":${key}"]`)
  }

  getWidgetDescription(key: string) {
    return this.page
      .locator(`[data-widget-key$=":${key}"]`)
      .getByTestId(TestIds.appMode.widgetDescription)
  }

  /** Get a FormDropdown widget by its key (e.g. "10:image"). */
  getSelectDropdown(key: string): WidgetSelectDropdownFixture {
    return new WidgetSelectDropdownFixture(this.getWidgetItem(key))
  }

  /** Scroll only the widget list so the widget's row sits at the list's top edge. */
  async scrollWidgetToListTop(key: string) {
    await this.container.evaluate((list, selector) => {
      const item = list.querySelector(selector)
      if (!item) throw new Error(`Missing widget ${selector}`)
      list.scrollTop +=
        item.getBoundingClientRect().top - list.getBoundingClientRect().top
    }, `[data-widget-key$=":${key}"]`)
  }

  /** Fill a textarea widget (e.g. CLIP Text Encode prompt). */
  async fillTextarea(key: string, value: string) {
    const widget = this.getWidgetItem(key)
    await widget.locator('textarea').fill(value)
  }

  /** Drag a textarea widget's native resize grip vertically. */
  async resizeTextareaBy(key: string, deltaY: number) {
    const box = await this.getWidgetItem(key).locator('textarea').boundingBox()
    if (!box) throw new Error(`Textarea for ${key} has no layout`)

    const bottomRightCorner = {
      x: box.x + box.width - 3,
      y: box.y + box.height - 3
    }
    await this.page.mouse.move(bottomRightCorner.x, bottomRightCorner.y)
    await this.page.mouse.down()
    await this.page.mouse.move(
      bottomRightCorner.x,
      bottomRightCorner.y + deltaY,
      { steps: 10 }
    )
    await this.page.mouse.up()
  }

  /**
   * Set a number input widget value (INT or FLOAT).
   * Targets the last input inside the widget — this works for both
   * ScrubableNumberInput (single input) and slider+InputNumber combos
   * (last input is the editable number field).
   */
  async fillNumber(key: string, value: string) {
    const widget = this.getWidgetItem(key)
    const input = widget.locator('input').last()
    await input.fill(value)
    await input.press('Enter')
  }

  /** Fill a string text input widget (e.g. filename_prefix). */
  async fillText(key: string, value: string) {
    const widget = this.getWidgetItem(key)
    await widget.locator('input').fill(value)
  }

  /** Select an option from a combo/select widget. */
  async selectOption(key: string, optionName: string) {
    await new WidgetSelectDefaultFixture(this.getWidgetItem(key)).selectOption(
      optionName
    )
  }

  /**
   * Intercept the /api/prompt POST, click Run, and return the prompt payload.
   * Fulfills the route with a mock success response.
   */
  async runAndCapturePrompt(): Promise<
    Record<string, { inputs: Record<string, unknown> }>
  > {
    await this.page.route(
      '**/api/prompt',
      async (route) => {
        await route.fulfill({
          status: 200,
          body: JSON.stringify({
            prompt_id: 'test-id',
            number: 1,
            node_errors: {}
          })
        })
      },
      { times: 1 }
    )

    const responsePromise = this.page.waitForResponse('**/api/prompt')
    await this.comfyPage.appMode.runButton.click()
    const response = await responsePromise

    return response.request().postDataJSON().prompt
  }
}
