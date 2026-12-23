import { readonly, ref } from 'vue'

const isHeaderCollapsed = ref(false)

const COLLAPSE_ABOVE_PX = 24
const EXPAND_BELOW_PX = 4

export function useSettingsHeaderCollapse() {
  function handlePanelScroll(event: Event) {
    const scroller = event.target
    if (!(scroller instanceof HTMLElement)) return

    const { scrollTop } = scroller
    if (!isHeaderCollapsed.value && scrollTop > COLLAPSE_ABOVE_PX) {
      isHeaderCollapsed.value = true
    } else if (isHeaderCollapsed.value && scrollTop < EXPAND_BELOW_PX) {
      isHeaderCollapsed.value = false
    }
  }

  function resetHeaderCollapse() {
    isHeaderCollapsed.value = false
  }

  return {
    isHeaderCollapsed: readonly(isHeaderCollapsed),
    handlePanelScroll,
    resetHeaderCollapse,
  }
}
