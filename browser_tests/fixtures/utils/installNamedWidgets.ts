import type { Page } from '@playwright/test'

export async function installNamedWidgets(page: Page, type: string) {
  await page.evaluate((type) => {
    const proto = window.LiteGraph!.registered_node_types[type].prototype
    const configure = proto.onConfigure
    proto.onConfigure = function (data) {
      configure?.call(this, data)
      const values: unknown = data.widgets_values
      if (!values || typeof values !== 'object' || Array.isArray(values)) return
      for (const widget of this.widgets ?? []) {
        const value: unknown = Reflect.get(values, widget.name)
        if (typeof value === 'string') widget.value = value
      }
    }
    proto.onSerialize = function (data) {
      Reflect.set(
        data,
        'widgets_values',
        Object.fromEntries(
          (this.widgets ?? []).map(({ name, value }) => [name, value]),
        ),
      )
    }
  }, type)
}
