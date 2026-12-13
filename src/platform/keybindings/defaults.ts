import type { Keybinding } from '@comfyorg/keybindings/types'

export const CORE_KEYBINDINGS: Keybinding[] = [
  {
    combo: {
      ctrl: true,
      key: '/'
    },
    commandId: 'Comfy.NewTabStart.FocusSearch'
  },
  {
    combo: {
      ctrl: true,
      key: 'Enter'
    },
    commandId: 'Comfy.QueuePrompt'
  },
  {
    combo: {
      ctrl: true,
      shift: true,
      key: 'Enter'
    },
    commandId: 'Comfy.QueuePromptFront'
  },
  {
    combo: {
      ctrl: true,
      alt: true,
      key: 'Enter'
    },
    commandId: 'Comfy.Interrupt'
  },
  {
    combo: {
      key: 'r'
    },
    commandId: 'Comfy.RefreshNodeDefinitions'
  },
  {
    combo: {
      key: 'w'
    },
    commandId: 'Workspace.ToggleSidebarTab.workflows'
  },
  {
    combo: {
      key: 'n'
    },
    commandId: 'Workspace.ToggleSidebarTab.node-library'
  },
  {
    combo: {
      key: 'm'
    },
    commandId: 'Workspace.ToggleSidebarTab.model-library'
  },
  {
    combo: {
      key: 'a'
    },
    commandId: 'Workspace.ToggleSidebarTab.assets'
  },
  {
    combo: {
      alt: true,
      key: 'm'
    },
    commandId: 'Comfy.ToggleLinear'
  },
  {
    combo: {
      alt: true,
      key: 'µ'
    },
    commandId: 'Comfy.ToggleLinear'
  },
  {
    combo: {
      key: 's',
      ctrl: true
    },
    commandId: 'Comfy.SaveWorkflow'
  },
  {
    combo: {
      key: 'o',
      ctrl: true
    },
    commandId: 'Comfy.OpenWorkflow'
  },
  {
    combo: {
      key: 'g',
      ctrl: true
    },
    commandId: 'Comfy.Graph.GroupSelectedNodes'
  },
  {
    combo: {
      key: ',',
      ctrl: true
    },
    commandId: 'Comfy.ShowSettingsDialog'
  },
  {
    combo: {
      key: '=',
      alt: true
    },
    commandId: 'Comfy.Canvas.ZoomIn',
    targetElementId: 'graph-canvas'
  },
  {
    combo: {
      key: '+',
      alt: true,
      shift: true
    },
    commandId: 'Comfy.Canvas.ZoomIn',
    targetElementId: 'graph-canvas'
  },
  {
    combo: {
      key: '+',
      alt: true
    },
    commandId: 'Comfy.Canvas.ZoomIn',
    targetElementId: 'graph-canvas'
  },
  {
    combo: {
      key: '-',
      alt: true
    },
    commandId: 'Comfy.Canvas.ZoomOut',
    targetElementId: 'graph-canvas'
  },
  {
    combo: {
      key: '.'
    },
    commandId: 'Comfy.Canvas.FitView',
    targetElementId: 'graph-canvas-container'
  },
  {
    combo: {
      key: 'p'
    },
    commandId: 'Comfy.Canvas.ToggleSelected.Pin',
    targetElementId: 'graph-canvas-container'
  },
  {
    combo: {
      key: 'c',
      alt: true
    },
    commandId: 'Comfy.Canvas.ToggleSelectedNodes.Collapse',
    targetElementId: 'graph-canvas-container'
  },
  {
    combo: {
      key: 'b',
      ctrl: true
    },
    commandId: 'Comfy.Canvas.ToggleSelectedNodes.Bypass',
    targetElementId: 'graph-canvas-container'
  },
  {
    combo: {
      key: 'm',
      ctrl: true
    },
    commandId: 'Comfy.Canvas.ToggleSelectedNodes.Mute',
    targetElementId: 'graph-canvas-container'
  },
  {
    combo: {
      key: 'l'
    },
    commandId: 'Comfy.Canvas.ToggleSelectedNodes.Links',
    targetElementId: 'graph-canvas-container'
  },
  {
    combo: {
      key: '`',
      ctrl: true
    },
    commandId: 'Workspace.ToggleBottomPanelTab.logs-terminal'
  },
  {
    combo: {
      key: 'e',
      ctrl: true,
      shift: true
    },
    commandId: 'Comfy.Graph.ConvertToSubgraph'
  },
  {
    combo: {
      key: 'm',
      alt: true,
      shift: true
    },
    commandId: 'Comfy.Canvas.ToggleMinimap'
  },
  {
    combo: {
      ctrl: true,
      shift: true,
      key: 'k'
    },
    commandId: 'Workspace.ToggleBottomPanel.Shortcuts'
  },
  {
    combo: {
      key: 'v'
    },
    commandId: 'Comfy.Canvas.Unlock'
  },
  {
    combo: {
      key: 'h'
    },
    commandId: 'Comfy.Canvas.Lock'
  },
  {
    combo: {
      key: 'Escape'
    },
    commandId: 'Comfy.Graph.ExitSubgraph'
  },
  {
    combo: {
      ctrl: true,
      key: 'a'
    },
    commandId: 'Comfy.Canvas.SelectAll',
    targetElementId: 'graph-canvas-container'
  },
  {
    combo: {
      ctrl: true,
      shift: true,
      key: 'v'
    },
    commandId: 'Comfy.Canvas.PasteFromClipboardWithConnect',
    targetElementId: 'graph-canvas-container'
  },
  {
    combo: {
      key: 'Delete'
    },
    commandId: 'Comfy.Canvas.DeleteSelectedItems',
    targetElementId: 'graph-canvas-container'
  },
  {
    combo: {
      key: 'Backspace'
    },
    commandId: 'Comfy.Canvas.DeleteSelectedItems',
    targetElementId: 'graph-canvas-container'
  }
]

export function coreKeybindingTarget(commandId: string) {
  const defaults = CORE_KEYBINDINGS.filter(
    (binding) => binding.commandId === commandId
  )
  const target = defaults[0]?.targetElementId
  return defaults.every((binding) => binding.targetElementId === target)
    ? target
    : undefined
}
