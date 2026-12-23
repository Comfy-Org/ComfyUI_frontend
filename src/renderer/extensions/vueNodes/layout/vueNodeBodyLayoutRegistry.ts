import type { InjectionKey, ShallowRef } from 'vue'

import type { BodyItem, PlacedBodyRow } from './vueNodeBodyLayout'

export interface VueNodeBodyContext {
  slotItems: ShallowRef<(() => BodyItem[]) | undefined>
  widgetItems: ShallowRef<(() => BodyItem[]) | undefined>
  rowOf: (key: string) => PlacedBodyRow | undefined
  reportContentHeight: (key: string, height: number) => void
}

export const vueNodeBodyKey: InjectionKey<VueNodeBodyContext> =
  Symbol('vueNodeBody')
