import { RenderShape } from '@comfyorg/graph-model/globalEnums'
import { z } from 'zod'

const nodeSlotSchema = z.object({
  CLIP: z.string(),
  CLIP_VISION: z.string(),
  CLIP_VISION_OUTPUT: z.string(),
  CONDITIONING: z.string(),
  CONTROL_NET: z.string(),
  IMAGE: z.string(),
  LATENT: z.string(),
  MASK: z.string(),
  MODEL: z.string(),
  STYLE_MODEL: z.string(),
  VAE: z.string(),
  NOISE: z.string(),
  GUIDER: z.string(),
  SAMPLER: z.string(),
  SIGMAS: z.string(),
  TAESD: z.string(),
})

const litegraphBaseSchema = z.object({
  BACKGROUND_IMAGE: z.string(),
  CLEAR_BACKGROUND_COLOR: z.string(),
  NODE_TITLE_COLOR: z.string(),
  NODE_SELECTED_TITLE_COLOR: z.string(),
  NODE_TEXT_COLOR: z.string(),
  NODE_TEXT_HIGHLIGHT_COLOR: z.string(),
  NODE_DEFAULT_COLOR: z.string(),
  NODE_DEFAULT_BGCOLOR: z.string(),
  NODE_DEFAULT_BOXCOLOR: z.string(),
  NODE_DEFAULT_SHAPE: z.union([
    z.literal(RenderShape.BOX),
    z.literal(RenderShape.ROUND),
    z.literal(RenderShape.CARD),
    z.string(),
  ]),
  NODE_WIDGET_GAP: z.number(),
  NODE_LIGHTNESS: z.number().optional(),
  LINK_STYLE: z.enum(['solid', 'chalk']).optional(),
  NODE_BOX_OUTLINE_COLOR: z.string(),
  NODE_BYPASS_BGCOLOR: z.string(),
  NODE_ERROR_COLOUR: z.string(),
  DEFAULT_SHADOW_COLOR: z.string(),
  WIDGET_BGCOLOR: z.string(),
  WIDGET_OUTLINE_COLOR: z.string(),
  WIDGET_TEXT_COLOR: z.string(),
  WIDGET_SECONDARY_TEXT_COLOR: z.string(),
  WIDGET_DISABLED_TEXT_COLOR: z.string(),
  LINK_COLOR: z.string(),
  EVENT_LINK_COLOR: z.string(),
  CONNECTING_LINK_COLOR: z.string(),
  BADGE_FG_COLOR: z.string(),
  BADGE_BG_COLOR: z.string(),
})

export const comfyBaseSchema = z.object({
  ['fg-color']: z.string(),
  ['bg-color']: z.string(),
  ['bg-img']: z.string().optional(),
  ['comfy-menu-bg']: z.string(),
  ['comfy-menu-secondary-bg']: z.string(),
  ['comfy-input-bg']: z.string(),
  ['input-text']: z.string(),
  ['descrip-text']: z.string(),
  ['drag-text']: z.string(),
  ['error-text']: z.string(),
  ['border-color']: z.string(),
  ['tr-even-bg-color']: z.string(),
  ['tr-odd-bg-color']: z.string(),
  ['content-bg']: z.string(),
  ['content-fg']: z.string(),
  ['content-hover-bg']: z.string(),
  ['content-hover-fg']: z.string(),
  ['bar-shadow']: z.string(),
  ['contrast-mix-color']: z.string().optional(),
  ['interface-stroke']: z.string().optional(),
  ['interface-panel-surface']: z.string().optional(),
  ['interface-panel-box-shadow']: z.string().optional(),
  ['interface-panel-drop-shadow']: z.string().optional(),
  ['interface-floating-panel-shadow']: z.string().optional(),
  ['interface-panel-hover-surface']: z.string().optional(),
  ['interface-panel-selected-surface']: z.string().optional(),
  ['interface-button-hover-surface']: z.string().optional(),
})

const pxLength = z.string().regex(/^-?\d+(\.\d+)?px$/)

const pxThemeTokenSchemas = {
  ['node-header-height']: pxLength,
  ['node-slot-inset']: pxLength,
  ['node-slot-block-margin-bottom']: pxLength,
  ['node-socket-row-overlap']: pxLength,
}

/** Theme tokens that layout code reads as numbers; each holds a px length. */
export type PxThemeToken = keyof typeof pxThemeTokenSchemas

/** Design-system theme variables a palette may override: the shadcn/tweakcn contract plus the node layer. */
export const themeSchema = z
  .object({
    background: z.string(),
    foreground: z.string(),
    card: z.string(),
    popover: z.string(),
    primary: z.string(),
    secondary: z.string(),
    muted: z.string(),
    ['muted-foreground']: z.string(),
    accent: z.string(),
    destructive: z.string(),
    border: z.string(),
    input: z.string(),
    control: z.string(),
    ['control-foreground']: z.string(),
    ring: z.string(),
    node: z.string(),
    ['node-foreground']: z.string(),
    ['node-header']: z.string(),
    ['node-border']: z.string(),
    ['node-radius']: z.string(),
    ['node-title-font-size']: z.string(),
    ...pxThemeTokenSchemas,
    ['node-widget-height']: z.string(),
    ['node-widget-radius']: z.string(),
    ['node-widget-border-width']: z.string(),
    ['node-widget-value']: z.string(),
    ['node-widget-disabled']: z.string(),
    warning: z.string(),
    success: z.string(),
    ['chart-1']: z.string(),
    ['chart-2']: z.string(),
    ['chart-3']: z.string(),
    ['chart-4']: z.string(),
    ['chart-5']: z.string(),
    ['shadow-color']: z.string(),
  })
  .partial()

const colorsSchema = z.object({
  node_slot: nodeSlotSchema,
  litegraph_base: litegraphBaseSchema,
  comfy_base: comfyBaseSchema,
  theme: themeSchema.optional(),
})

const partialColorsSchema = z.object({
  node_slot: nodeSlotSchema.partial(),
  litegraph_base: litegraphBaseSchema.partial(),
  comfy_base: comfyBaseSchema.partial(),
  theme: themeSchema.optional(),
})

export const themePresetSchema = z
  .object({
    id: z.string(),
    name: z.string(),
    colors: partialColorsSchema,
    light_theme: z.boolean().optional(),
    stylesheet: z.string().optional(),
    canvas_background_mode: z.enum(['tile', 'cover']).optional(),
  })
  .passthrough()

const completedPresetSchema = themePresetSchema.extend({ colors: colorsSchema })

export type Colors = z.infer<typeof colorsSchema>
export type ThemeTokens = z.infer<typeof themeSchema>

/** The px value of a resolved theme length token. */
export function themePx(tokens: ThemeTokens, name: PxThemeToken): number {
  return parseFloat(tokens[name] ?? '0')
}
export type ThemePreset = z.infer<typeof themePresetSchema>
export type CompletedThemePreset = z.infer<typeof completedPresetSchema>
export type ThemePresets = Record<string, ThemePreset>
