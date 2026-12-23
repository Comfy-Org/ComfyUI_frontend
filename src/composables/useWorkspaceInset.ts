import { onScopeDispose, watchEffect } from 'vue'

export const WORKSPACE_INSET_RIGHT = '--workspace-inset-right'

const insetPublishers = new Map<symbol, number>()

function publishCurrentInset(): void {
  const widths = [...insetPublishers.values()]
  if (widths.length === 0) {
    document.documentElement.style.removeProperty(WORKSPACE_INSET_RIGHT)
    return
  }
  const width = Math.max(...widths)
  document.documentElement.style.setProperty(
    WORKSPACE_INSET_RIGHT,
    `${width}px`,
  )
}

export function useWorkspaceInsetRight(widthPx: () => number): void {
  const publisher = Symbol()
  watchEffect(() => {
    insetPublishers.set(publisher, widthPx())
    publishCurrentInset()
  })
  onScopeDispose(() => {
    insetPublishers.delete(publisher)
    publishCurrentInset()
  })
}
