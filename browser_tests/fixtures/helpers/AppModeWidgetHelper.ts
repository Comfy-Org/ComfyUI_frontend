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

export class AppModeWidgetHelper {
  constructor(private readonly comfyPage: ComfyPageHost) {}

  private get page(): Page {
    return this.comfyPage.page
  }

  private get container(): Locator {
    return this.comfyPage.appMode.linearWidgets
  }

  getWidgetItem(key: string): Locator {
    return this.container.locator(`[data-widget-key$=":${key}"]`)
  }

  getWidgetDescription(key: string) {
    return this.page
      .locator(`[data-widget-key$=":${key}"]`)
      .getByTestId(TestIds.appMode.widgetDescription)
  }

  getSelectDropdown(key: string): WidgetSelectDropdownFixture {
    return new WidgetSelectDropdownFixture(this.getWidgetItem(key))
  }

  async fillTextarea(key: string, value: string) {
    const widget = this.getWidgetItem(key)
    await widget.locator('textarea').fill(value)
  }

  async resizeTextareaBy(key: string, deltaY: number) {
    const box = await this.getWidgetItem(key).locator('textarea').boundingBox()
    if (!box) throw new Error(`Textarea for ${key} has no layout`)

    const bottomRightCorner = {
      x: box.x + box.width - 3,
      y: box.y + box.height - 3,
    }
    await this.page.mouse.move(bottomRightCorner.x, bottomRightCorner.y)
    await this.page.mouse.down()
    await this.page.mouse.move(
      bottomRightCorner.x,
      bottomRightCorner.y + deltaY,
      { steps: 10 },
    )
    await this.page.mouse.up()
  }

  async fillNumber(key: string, value: string) {
    const widget = this.getWidgetItem(key)
    const input = widget.locator('input').last()
    await input.fill(value)
    await input.press('Enter')
  }

  async fillText(key: string, value: string) {
    const widget = this.getWidgetItem(key)
    await widget.locator('input').fill(value)
  }

  async selectOption(key: string, optionName: string) {
    await new WidgetSelectDefaultFixture(this.getWidgetItem(key)).selectOption(
      optionName,
    )
  }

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
            node_errors: {},
          }),
        })
      },
      { times: 1 },
    )

    const responsePromise = this.page.waitForResponse('**/api/prompt')
    await this.comfyPage.appMode.runButton.click()
    const response = await responsePromise

    return response.request().postDataJSON().prompt
  }
}
