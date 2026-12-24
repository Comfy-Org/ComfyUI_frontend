import type { ContextMenu } from '@comfyorg/litegraph/litegraph'
import {
  LGraphCanvas,
  LiteGraph,
  isComboWidget,
} from '@comfyorg/litegraph/litegraph'
import type {
  IContextMenuOptions,
  IContextMenuValue,
} from '@comfyorg/litegraph/types/contextMenu'

import { createTermMatcher } from '@/platform/searchRanking/termSearch'
import type { ComfyExtension } from '@/types/comfy'

// Adds filtering to combo context menus

type ContextMenuArgs = ConstructorParameters<typeof ContextMenu>

function addFilter(
  ctx: ContextMenu,
  values: readonly (string | IContextMenuValue | null)[],
  options: IContextMenuOptions = {},
): ContextMenu {
  if (options.className === 'dark' && values.length > 4) {
    const filter = document.createElement('input')
    filter.classList.add('comfy-context-menu-filter')
    filter.placeholder = 'Filter list'

    ctx.root.prepend(filter)

    const items = Array.from(
      ctx.root.querySelectorAll<HTMLElement>('.litemenu-entry'),
    )
    let displayedItems = [...items]
    let itemCount = displayedItems.length

    requestAnimationFrame(() => {
      const currentNode = LGraphCanvas.active_canvas.current_node
      const clickedComboValue = currentNode?.widgets
        ?.filter(isComboWidget)
        .find(
          ({ options: { values: widgetValues } }) =>
            Array.isArray(widgetValues) &&
            widgetValues.length === values.length &&
            widgetValues.every((v, i) => v === values[i]),
        )?.value

      let selectedIndex = clickedComboValue
        ? values.findIndex(
            (v) => typeof v === 'string' && v === clickedComboValue,
          )
        : 0
      if (selectedIndex < 0) {
        selectedIndex = 0
      }
      let selectedItem = displayedItems.at(selectedIndex)
      updateSelected()

      function updateSelected() {
        selectedItem?.style.setProperty('background-color', '')
        selectedItem?.style.setProperty('color', '')
        selectedItem = displayedItems.at(selectedIndex)
        selectedItem?.style.setProperty('background-color', '#ccc', 'important')
        selectedItem?.style.setProperty('color', '#000', 'important')
      }

      const positionList = () => {
        const rect = ctx.root.getBoundingClientRect()

        if (rect.top < 0) {
          const scale =
            1 - ctx.root.getBoundingClientRect().height / ctx.root.clientHeight

          const shift = (ctx.root.clientHeight * scale) / 2

          ctx.root.style.top = -shift + 'px'
        }
      }

      filter.addEventListener('keydown', (event) => {
        switch (event.key) {
          case 'ArrowUp':
            event.preventDefault()
            if (selectedIndex === 0) {
              selectedIndex = itemCount - 1
            } else {
              selectedIndex--
            }
            updateSelected()
            break
          case 'ArrowRight':
            event.preventDefault()
            selectedIndex = itemCount - 1
            updateSelected()
            break
          case 'ArrowDown':
            event.preventDefault()
            if (selectedIndex === itemCount - 1) {
              selectedIndex = 0
            } else {
              selectedIndex++
            }
            updateSelected()
            break
          case 'ArrowLeft':
            event.preventDefault()
            selectedIndex = 0
            updateSelected()
            break
          case 'Enter':
            selectedItem?.click()
            break
          case 'Escape':
            ctx.close()
            break
        }
      })

      filter.addEventListener('input', () => {
        const matches = createTermMatcher(filter.value)
        displayedItems = items.filter((item) => {
          const isVisible = !matches || matches([item.textContent])
          item.style.display = isVisible ? 'block' : 'none'
          return isVisible
        })

        selectedIndex = Math.max(
          0,
          displayedItems.findIndex((d) => d === selectedItem),
        )
        itemCount = displayedItems.length

        updateSelected()

        if (options.event) {
          let top = options.event.clientY - 10

          const bodyRect = document.body.getBoundingClientRect()

          const rootRect = ctx.root.getBoundingClientRect()
          if (bodyRect.height && top > bodyRect.height - rootRect.height - 10) {
            top = Math.max(0, bodyRect.height - rootRect.height - 10)
          }

          ctx.root.style.top = top + 'px'
          positionList()
        }
      })

      requestAnimationFrame(() => {
        filter.focus()

        positionList()
      })
    })
  }
  return ctx
}

export const contextMenuFilterExtension: ComfyExtension = {
  name: 'Comfy.ContextMenuFilter',
  init() {
    // Custom nodes wrap this with `orig.call(this, ...)`, so it must stay callable
    LiteGraph.ContextMenu = new Proxy(LiteGraph.ContextMenu, {
      construct: (target, args: ContextMenuArgs) =>
        addFilter(new target(...args), ...args),
      apply: (target, _thisArg, args: ContextMenuArgs) =>
        addFilter(new target(...args), ...args),
    })
  },
}
