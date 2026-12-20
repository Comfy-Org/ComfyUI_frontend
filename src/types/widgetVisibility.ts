import type {
  WidgetSurface,
  WidgetSurfaceTier,
  WidgetSurfaces,
  WidgetVisibilityComponent,
} from '@comfyorg/graph-model/widgetVisibility'
export type {
  WidgetSurface,
  WidgetSurfaces,
  WidgetVisibilityComponent,
} from '@comfyorg/graph-model/widgetVisibility'

import { isPlainObject } from 'es-toolkit'

import {
  WIDGET_SURFACES,
  WIDGET_SURFACE_TIERS,
} from '@comfyorg/graph-model/widgetSurfaces'
export { WIDGET_SURFACES } from '@comfyorg/graph-model/widgetSurfaces'

function isWidgetSurfaces(value: unknown): value is WidgetSurfaces {
  return (
    isPlainObject(value) &&
    WIDGET_SURFACES.every((surface) =>
      WIDGET_SURFACE_TIERS.some((tier) => value[surface] === tier),
    )
  )
}

export interface WidgetVisibilitySource {
  type: string
  hidden?: boolean
  advanced?: boolean
  options?: {
    hidden?: boolean
    advanced?: boolean
    surfaces?: WidgetSurfaces
    canvasOnly?: boolean
    hideInPanel?: boolean
  }
}

export function isLegacyHiddenWidgetType(
  type: string | null | undefined,
): boolean {
  if (!type) return false
  const normalized = type.toLowerCase()
  return normalized.includes('hidden') || normalized.startsWith('tschide')
}

export function isLegacyWidgetHidingType(
  type: string | null | undefined,
): boolean {
  if (!type) return false
  return (
    isLegacyHiddenWidgetType(type) ||
    type === 'converted-widget' ||
    type.startsWith('converted-widget:')
  )
}

export function deriveWidgetSurfaces(
  source: WidgetVisibilitySource,
): WidgetSurfaces {
  const canvas: WidgetSurfaceTier = source.advanced ? 'advanced' : 'shown'
  const specTier: WidgetSurfaceTier =
    (source.options?.advanced ?? source.advanced) ? 'advanced' : 'shown'
  const vueNode: WidgetSurfaceTier = source.options?.canvasOnly
    ? 'never'
    : specTier
  const surfaces: WidgetSurfaces = {
    canvas,
    vueNode,
    panel: source.options?.hideInPanel ? 'never' : vueNode,
  }
  const declaredSurfaces = source.options?.surfaces
  return isWidgetSurfaces(declaredSurfaces)
    ? {
        canvas: declaredSurfaces.canvas,
        vueNode: declaredSurfaces.vueNode,
        panel: declaredSurfaces.panel,
      }
    : surfaces
}

export function deriveWidgetVisibility(
  source: WidgetVisibilitySource,
): WidgetVisibilityComponent {
  const hidden =
    source.hidden ??
    source.options?.hidden ??
    isLegacyHiddenWidgetType(source.type)
  return {
    surfaces: deriveWidgetSurfaces(source),
    suppression: { byExtension: hidden, byConnection: false },
  }
}

function isTierVisible(
  tier: WidgetSurfaceTier,
  view: { showAdvanced: boolean },
): boolean {
  switch (tier) {
    case 'shown':
      return true
    case 'advanced':
      return view.showAdvanced
    case 'never':
      return false
    default: {
      const unreachable: never = tier
      return unreachable
    }
  }
}

export function isWidgetVisibleOnSurface(
  visibility: WidgetVisibilityComponent,
  surface: WidgetSurface,
  view: { showAdvanced: boolean },
): boolean {
  const { surfaces, suppression } = visibility
  if (suppression.byExtension || suppression.byConnection) return false
  return isTierVisible(surfaces[surface], view)
}

export function occupiesCanvasRow(
  visibility: WidgetVisibilityComponent,
  view: { showAdvanced: boolean },
): boolean {
  if (visibility.suppression.byExtension) return false
  return (
    visibility.suppression.byConnection ||
    isTierVisible(visibility.surfaces.canvas, view)
  )
}

function isNeverShown(surfaces: WidgetSurfaces): boolean {
  return (
    surfaces.canvas === 'never' &&
    surfaces.vueNode === 'never' &&
    surfaces.panel === 'never'
  )
}

export function isWidgetHidden(visibility: WidgetVisibilityComponent): boolean {
  return (
    visibility.suppression.byExtension ||
    visibility.suppression.byConnection ||
    isNeverShown(visibility.surfaces)
  )
}

export function isWidgetHiddenInPanel(
  visibility: WidgetVisibilityComponent,
): boolean {
  return visibility.surfaces.panel === 'never'
}

export function setWidgetHiddenInPanel(
  visibility: WidgetVisibilityComponent,
  hidden: boolean,
): void {
  visibility.surfaces.panel = hidden ? 'never' : visibility.surfaces.vueNode
}

export function isWidgetAdvanced(
  visibility: WidgetVisibilityComponent,
): boolean {
  const { canvas, vueNode, panel } = visibility.surfaces
  return canvas === 'advanced' || vueNode === 'advanced' || panel === 'advanced'
}

export function setWidgetAdvanced(
  visibility: WidgetVisibilityComponent,
  advanced: boolean,
  surfaces: readonly WidgetSurface[] = WIDGET_SURFACES,
): void {
  const from: WidgetSurfaceTier = advanced ? 'shown' : 'advanced'
  const to: WidgetSurfaceTier = advanced ? 'advanced' : 'shown'
  const { surfaces: widgetSurfaces } = visibility
  for (const surface of surfaces) {
    if (widgetSurfaces[surface] === from) widgetSurfaces[surface] = to
  }
}

export function applyLegacyHiddenWrite(
  visibility: WidgetVisibilityComponent,
  hidden: boolean,
): void {
  visibility.suppression.byExtension = hidden
}

export function applyLegacyCanvasOnlyWrite(
  visibility: WidgetVisibilityComponent,
  source: WidgetVisibilitySource,
): void {
  const { vueNode, panel } = deriveWidgetSurfaces({
    ...source,
    advanced: visibility.surfaces.canvas === 'advanced',
  })
  visibility.surfaces.vueNode = vueNode
  visibility.surfaces.panel = panel
}

export function applyLegacyAdvancedWrite(
  visibility: WidgetVisibilityComponent,
  advanced: boolean | undefined,
  hasRegistrationAdvanced: boolean,
): void {
  const surfaces: readonly WidgetSurface[] = hasRegistrationAdvanced
    ? ['canvas']
    : WIDGET_SURFACES
  setWidgetAdvanced(visibility, advanced === true, surfaces)
}
