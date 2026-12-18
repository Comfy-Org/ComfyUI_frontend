import { z } from 'zod'

import { defineWidgetComponentStore } from './widgetComponentStore'

export const useWidgetOpeningFolderStore = defineWidgetComponentStore({
  id: 'widgetOpeningFolder',
  schema: z
    .array(z.string().min(1))
    .min(1)
    .transform((directory) => ({ directory })),
  encode: ({ directory }) => [...directory]
})
