import type { WIDGET_SURFACES, WIDGET_SURFACE_TIERS } from './widgetSurfaces'

export type WidgetSurface = (typeof WIDGET_SURFACES)[number]

export type WidgetSurfaceTier = (typeof WIDGET_SURFACE_TIERS)[number]

export type WidgetSurfaces = Record<WidgetSurface, WidgetSurfaceTier>

export interface WidgetSuppression {
  byExtension: boolean
  byConnection: boolean
  /**
   * A user hid this input on this node instance (subgraph Hide input). Unlike
   * an author-advanced tier, no "show advanced" view brings it back; only the
   * user's Show clears it. Absent means not hidden.
   */
  byUser?: boolean
}

export interface WidgetVisibilityComponent {
  surfaces: WidgetSurfaces
  suppression: WidgetSuppression
}
