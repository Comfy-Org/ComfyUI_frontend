import type { Ref } from 'vue'
import { ref } from 'vue'
import { useMaskEditorStore } from './maskEditorStore'

function isTextEntryTarget(element: Element | null): boolean {
  return (
    element instanceof HTMLInputElement ||
    element instanceof HTMLTextAreaElement ||
    (element instanceof HTMLElement && element.isContentEditable)
  )
}

export function useKeyboard(containerRef?: Ref<HTMLElement | undefined>) {
  const store = useMaskEditorStore()

  const keysDown = ref<string[]>([])

  const isKeyDown = (key: string): boolean => {
    return keysDown.value.includes(key)
  }

  const clearKeys = (): void => {
    keysDown.value = []
  }

  const handleSpaceKey = (event: KeyboardEvent): void => {
    const activeElement = document.activeElement
    const isStuckInsideEditor =
      activeElement !== null && !!containerRef?.value?.contains(activeElement)
    if (isTextEntryTarget(activeElement) && !isStuckInsideEditor) return

    event.preventDefault()
    if (activeElement instanceof HTMLElement) {
      activeElement.blur()
    }
  }

  const handleKeyDown = (event: KeyboardEvent): void => {
    if (!keysDown.value.includes(event.key)) {
      keysDown.value.push(event.key)
    }

    if (event.key === ' ') {
      handleSpaceKey(event)
    }

    if ((event.ctrlKey || event.metaKey) && !event.altKey) {
      const key = event.key.toUpperCase()

      if ((key === 'Y' && !event.shiftKey) || (key === 'Z' && event.shiftKey)) {
        store.canvasHistory.redo()
      } else if (key === 'Z' && !event.shiftKey) {
        store.canvasHistory.undo()
      }
    }
  }

  const handleKeyUp = (event: KeyboardEvent): void => {
    keysDown.value = keysDown.value.filter((key) => key !== event.key)
  }

  const addListeners = (): void => {
    document.addEventListener('keydown', handleKeyDown, true)
    document.addEventListener('keyup', handleKeyUp)
    window.addEventListener('blur', clearKeys)
  }

  const removeListeners = (): void => {
    document.removeEventListener('keydown', handleKeyDown, true)
    document.removeEventListener('keyup', handleKeyUp)
    window.removeEventListener('blur', clearKeys)
  }

  return {
    isKeyDown,
    addListeners,
    removeListeners,
  }
}
