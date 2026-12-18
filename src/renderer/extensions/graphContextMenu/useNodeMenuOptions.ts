import { computed } from 'vue'
import { useI18n } from 'vue-i18n'

import { useSelectedLiteGraphItems } from '@/composables/canvas/useSelectedLiteGraphItems'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { LGraphEventMode } from '@/lib/litegraph/src/litegraph'

import { useThemeStore } from '@/platform/theme/themeStore'

import type { MenuOption } from './menuOption'
import { useNodeCustomization } from './useNodeCustomization'
import { useSelectedNodeActions } from './useSelectedNodeActions'
import type { NodeSelectionState } from '@/composables/graph/useSelectionState'

export function useNodeMenuOptions() {
  const { t } = useI18n()
  const themeStore = useThemeStore()
  const { shapeOptions, applyShape, applyColor, colorOptions } =
    useNodeCustomization()
  const {
    fitSelectedNodeHeights,
    toggleNodeCollapse,
    toggleNodePin,
    toggleNodeBypass,
    runBranch
  } = useSelectedNodeActions()
  const { areAllSelectedNodesInMode } = useSelectedLiteGraphItems()

  const shapeSubmenu = computed(() =>
    shapeOptions.map((shape) => ({
      label: shape.localizedName,
      action: () => applyShape(shape)
    }))
  )

  const colorSubmenu = computed(() => {
    return colorOptions.map((colorOption) => ({
      label: colorOption.localizedName,
      color: themeStore.toNodeColor(colorOption.value),
      action: () => applyColor(colorOption)
    }))
  })

  const getNodeVisualOptions = (
    states: NodeSelectionState,
    bump: () => void,
    nodes: readonly Pick<LGraphNode, 'collapsible' | 'resizable'>[] = []
  ): MenuOption[] => [
    ...(nodes.length && !nodes.some((node) => node.collapsible)
      ? []
      : [
          {
            id: 'collapse',
            label: states.collapsed
              ? t('contextMenu.Expand Node')
              : t('contextMenu.Minimize Node'),
            icon: states.collapsed
              ? 'icon-[lucide--maximize-2]'
              : 'icon-[lucide--minimize-2]',
            action: () => {
              toggleNodeCollapse()
              bump()
            }
          } satisfies MenuOption
        ]),
    ...(states.collapsed ||
    states.pinned ||
    (nodes.length && !nodes.some((node) => node.resizable !== false))
      ? []
      : [
          {
            id: 'fitHeight',
            label: t('contextMenu.Fit Height'),
            icon: 'icon-[lucide--fold-vertical]',
            action: fitSelectedNodeHeights
          } satisfies MenuOption
        ]),
    {
      id: 'shape',
      label: t('contextMenu.Shape'),
      icon: 'icon-[lucide--box]',
      hasSubmenu: true,
      submenu: shapeSubmenu.value,
      isShapePicker: true,
      action: () => {}
    },
    {
      id: 'color',
      label: t('contextMenu.Color'),
      icon: 'icon-[lucide--palette]',
      hasSubmenu: true,
      submenu: colorSubmenu.value,
      isColorPicker: true,
      action: () => {}
    }
  ]

  const getPinOption = (
    states: NodeSelectionState,
    bump: () => void
  ): MenuOption => ({
    id: 'pin',
    label: states.pinned ? t('contextMenu.Unpin') : t('contextMenu.Pin'),
    icon: states.pinned ? 'icon-[lucide--pin-off]' : 'icon-[lucide--pin]',
    action: () => {
      toggleNodePin()
      bump()
    }
  })

  const getBypassOption = (bump: () => void): MenuOption => ({
    id: 'bypass',
    label: areAllSelectedNodesInMode(LGraphEventMode.BYPASS)
      ? t('contextMenu.Remove Bypass')
      : t('contextMenu.Bypass'),
    icon: 'icon-[lucide--redo-dot]',
    shortcut: 'Ctrl+B',
    action: () => {
      toggleNodeBypass()
      bump()
    }
  })

  const getRunBranchOption = (): MenuOption => ({
    id: 'runBranch',
    label: t('contextMenu.Run Branch'),
    icon: 'icon-[lucide--play]',
    action: runBranch
  })

  const getNodeInfoOption = (openNodeInfo: () => boolean): MenuOption => ({
    id: 'nodeInfo',
    label: t('contextMenu.Node Info'),
    icon: 'icon-[lucide--info]',
    action: openNodeInfo
  })

  return {
    getNodeInfoOption,
    getNodeVisualOptions,
    getPinOption,
    getBypassOption,
    getRunBranchOption,
    colorSubmenu
  }
}
