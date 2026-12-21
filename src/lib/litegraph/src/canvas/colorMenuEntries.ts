import type { ColorOption } from '@comfyorg/graph-model/interfaces'
import { nodeColorChoices } from '@comfyorg/graph-model/nodeColorChoices'

import type { IContextMenuValue } from '@/lib/litegraph/src/types/contextMenu'

/** Native color menu entries with swatches; the no-color entry's value is null. */
export function colorMenuEntries(
  palette: Readonly<Record<string, ColorOption>>,
): IContextMenuValue<string | null>[] {
  return nodeColorChoices(palette).map(({ name, option }) =>
    option
      ? {
          value: name,
          content:
            `<span style='display: block; color: #999; padding-left: 4px;` +
            ` border-left: 8px solid ${option.color}; background-color:${option.bgcolor}'>${name}</span>`,
        }
      : {
          value: null,
          content:
            "<span style='display: block; padding-left: 4px;'>No color</span>",
        },
  )
}
