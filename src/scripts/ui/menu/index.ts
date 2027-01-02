import { ComfyButtonGroup } from '@/scripts/ui/components/buttonGroup'
import { $el } from '@/scripts/ui/utils'

import './menu.css'

export { ComfyButton } from '@/scripts/ui/components/button'
export { ComfySplitButton } from '@/scripts/ui/components/splitButton'
export { ComfyPopup } from '@/scripts/ui/components/popup'
export { ComfyAsyncDialog } from '@/scripts/ui/components/asyncDialog'
export { DraggableList } from '@/scripts/ui/draggableList'
export { applyTextReplacements, addStylesheet } from '@/scripts/utils'

export class ComfyAppMenu {
  actionsGroup: ComfyButtonGroup
  settingsGroup: ComfyButtonGroup
  viewGroup: ComfyButtonGroup
  element: HTMLElement

  constructor() {
    this.actionsGroup = new ComfyButtonGroup()
    this.settingsGroup = new ComfyButtonGroup()
    this.viewGroup = new ComfyButtonGroup()

    this.element = $el('div.flex.gap-2.mx-2', [
      this.actionsGroup.element,
      this.settingsGroup.element,
      this.viewGroup.element,
    ])
  }
}
