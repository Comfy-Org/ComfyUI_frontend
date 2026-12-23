import { fromPartial } from '@total-typescript/shoehorn'

import type { LGraph } from '@/lib/litegraph/src/litegraph'
import { registerApp } from '@/scripts/appRegistry'

export function registerStorybookApp(rootGraph?: LGraph) {
  registerApp(
    fromPartial<Parameters<typeof registerApp>[0]>({
      isGraphReady: !!rootGraph,
      rootGraph,
    }),
  )
}
