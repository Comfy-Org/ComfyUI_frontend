import { z } from 'zod'

import { defineWidgetComponentStore } from './widgetComponentStore'

export const useWidgetFavoriteStore = defineWidgetComponentStore({
  id: 'widgetFavorite',
  wireKey: 'favoritedWidgets',
  schema: z
    .number()
    .finite()
    .transform((rank) => ({ rank })),
  encode: ({ rank }) => rank,
})
