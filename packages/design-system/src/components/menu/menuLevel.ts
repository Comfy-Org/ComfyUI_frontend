import { shallowRef } from 'vue'
import type { InjectionKey, Ref, ShallowRef, VNode } from 'vue'

import type { SubmenuSide } from './submenuSide'

/** One open menu panel: its element, the side it opened on, and its parent. */
export interface MenuLevel {
  element: Readonly<Ref<HTMLElement | null>>
  side: Readonly<Ref<SubmenuSide>>
  parent?: MenuLevel
}

export const menuLevelKey: InjectionKey<MenuLevel> = Symbol('menuLevel')

export const menuSubTriggerKey: InjectionKey<ShallowRef<HTMLElement | null>> =
  Symbol('menuSubTrigger')

/** Tracks the element a reka `as-child` slot renders, whose template `ref` reka drops; bind `track` to `@vue:mounted` and `release` to `@vue:unmounted`. */
export function useSlotElement() {
  const element = shallowRef<HTMLElement | null>(null)
  return {
    element,
    track: ({ el }: VNode) => {
      element.value = el instanceof HTMLElement ? el : null
    },
    release: () => {
      element.value = null
    },
  }
}
