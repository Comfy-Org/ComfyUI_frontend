import { z } from 'zod'

import { defineWidgetComponentStore } from './widgetComponentStore'

export const useWidgetPreviewFitStore = defineWidgetComponentStore({
  id: 'widgetPreviewFit',
  wireKey: 'previewFit',
  schema: z.literal(true).transform(() => ({ fit: true as const })),
  encode: () => true,
})
