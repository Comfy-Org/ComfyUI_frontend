import type { CanvasSource } from '@/platform/nodeApi/shared/canvasSource'
import type { UiHandle } from '@/platform/nodeApi/v4/types'

import { createBadgeSlot, createButtonSlot } from './chromeItems'
import { showDialog } from './dialogs'
import { createGraphOverlays } from './graphOverlays'
import { showMenu } from './menus'
import { prompt } from './prompts'
import { addSidebarTab } from './sidebarTabs'
import { createViewportPanels } from './viewportPanels'

/** The UI members. */
export function createUi(canvas: () => CanvasSource | undefined) {
  const badges = createBadgeSlot()
  const buttons = createButtonSlot()
  const ui: UiHandle = {
    addSidebarTab,
    addTopBarBadge: badges.add,
    addActionBarButton: buttons.add,
    showDialog,
    showMenu,
    prompt,
    mountViewportPanel: createViewportPanels(canvas),
    mountGraphOverlay: createGraphOverlays(canvas)
  }
  return Object.freeze(ui)
}
