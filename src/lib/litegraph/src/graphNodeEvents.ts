import type { LGraphEventMap } from '@comfyorg/graph-model/LGraphEventMap'

import { CustomEventTarget } from './infrastructure/CustomEventTarget'

export const graphNodeEvents = new CustomEventTarget<{
  'node:attached': LGraphEventMap['node:added']
}>()
