import {
  LGraphCanvas,
  LiteGraph,
  LGraphNode
} from '@/lib/litegraph/src/litegraph'

import { useApp } from '@/scripts/appInstance'
import { ComfyWidgets } from '@/scripts/widgets'
import type { ComfyExtension } from '@/types/comfy'
import { FrontendOnlyNodeType } from '@comfyorg/graph-model/frontendOnlyNodes'

export const noteNodeExtension: ComfyExtension = {
  name: 'Comfy.NoteNode',
  registerCustomNodes() {
    class NoteNode extends LGraphNode {
      static override category: string
      static collapsable: boolean
      static title_mode: number
      static widgetsHoldUserContent = true

      groupcolor = LGraphCanvas.node_colors.yellow.groupcolor
      override isVirtualNode: boolean

      constructor(title: string) {
        super(title)

        this.color = LGraphCanvas.node_colors.yellow.color
        this.bgcolor = LGraphCanvas.node_colors.yellow.bgcolor

        ComfyWidgets.STRING(
          this,
          'text',
          ['STRING', { default: this.properties.text, multiline: true }],
          useApp()
        )

        this.serialize_widgets = true
        this.isVirtualNode = true
      }
    }

    LiteGraph.registerNodeType(
      FrontendOnlyNodeType.Note,
      Object.assign(NoteNode, {
        title_mode: LiteGraph.NORMAL_TITLE,
        title: 'Note',
        collapsable: true
      })
    )

    NoteNode.category = 'utilities'

    /** Markdown variant of NoteNode */
    class MarkdownNoteNode extends LGraphNode {
      static override title = 'Markdown Note'
      static widgetsHoldUserContent = true

      groupcolor = LGraphCanvas.node_colors.yellow.groupcolor

      constructor(title: string) {
        super(title)

        this.color = LGraphCanvas.node_colors.yellow.color
        this.bgcolor = LGraphCanvas.node_colors.yellow.bgcolor

        ComfyWidgets.MARKDOWN(
          this,
          'text',
          ['STRING', { default: this.properties.text }],
          useApp()
        )

        this.serialize_widgets = true
        this.isVirtualNode = true
      }
    }

    LiteGraph.registerNodeType(
      FrontendOnlyNodeType.MarkdownNote,
      MarkdownNoteNode
    )
    MarkdownNoteNode.category = 'utilities'
  }
}
