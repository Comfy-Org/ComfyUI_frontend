import type { ComfyWidgetConstructorV2 } from '@/types/widgetConstructor'

export const usePromptCompositionWidget =
  (): ComfyWidgetConstructorV2 => (node, inputSpec) =>
    node.addCustomWidget({
      type: 'promptcomposition',
      name: inputSpec.name,
      value:
        typeof inputSpec.default === 'string'
          ? inputSpec.default
          : '{"text":"","variables":[]}',
      options: { minNodeSize: [400, 480], socketless: true },
      y: 0,
      computeLayoutSize: () => ({ minHeight: 360, minWidth: 360 }),
    })
