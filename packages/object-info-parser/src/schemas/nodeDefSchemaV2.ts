import { z } from 'zod'

import {
  zBaseInputOptions,
  zBooleanInputOptions,
  zColorStop,
  zComboInputOptions,
  zFloatInputOptions,
  zIntInputOptions,
  zStringInputOptions,
} from '#/schemas/nodeDefSchema'

const zIntInputSpec = zIntInputOptions.extend({
  type: z.literal('INT'),
  name: z.string(),
  isOptional: z.boolean().optional(),
})

const zFloatInputSpec = zFloatInputOptions.extend({
  type: z.literal('FLOAT'),
  name: z.string(),
  isOptional: z.boolean().optional(),
})

const zBooleanInputSpec = zBooleanInputOptions.extend({
  type: z.literal('BOOLEAN'),
  name: z.string(),
  isOptional: z.boolean().optional(),
})

const zStringInputSpec = zStringInputOptions.extend({
  type: z.literal('STRING'),
  name: z.string(),
  isOptional: z.boolean().optional(),
})

const zComboInputSpec = zComboInputOptions.extend({
  type: z.literal('COMBO'),
  name: z.string(),
  isOptional: z.boolean().optional(),
})

const zColorInputSpec = zBaseInputOptions.extend({
  type: z.literal('COLOR'),
  name: z.string(),
  isOptional: z.boolean().optional(),
  default: z.string().optional(),
  options: z.object({ default: z.string().optional() }).optional(),
})

const zImageInputSpec = zBaseInputOptions.extend({
  type: z.literal('IMAGE'),
  name: z.string(),
  isOptional: z.boolean().optional(),
  options: z.record(z.string(), z.unknown()).optional(),
})

const zImageCompareInputSpec = zBaseInputOptions.extend({
  type: z.literal('IMAGECOMPARE'),
  name: z.string(),
  isOptional: z.boolean().optional(),
  options: z.record(z.string(), z.unknown()).optional(),
})

const zBoundingBoxInputSpec = zBaseInputOptions.extend({
  type: z.literal('BOUNDING_BOX'),
  name: z.string(),
  isOptional: z.boolean().optional(),
  component: z.enum(['ImageCrop']).optional(),
  default: z
    .object({
      x: z.number(),
      y: z.number(),
      width: z.number(),
      height: z.number(),
    })
    .optional(),
})

const zMarkdownInputSpec = zBaseInputOptions.extend({
  type: z.literal('MARKDOWN'),
  name: z.string(),
  isOptional: z.boolean().optional(),
  default: z.string().optional(),
})

const zChartInputSpec = zBaseInputOptions.extend({
  type: z.literal('CHART'),
  name: z.string(),
  isOptional: z.boolean().optional(),
  chartType: z.enum(['bar', 'line']).optional(),
  data: z.record(z.string(), z.unknown()).optional(),
  options: z
    .object({
      type: z.enum(['bar', 'line']).optional(),
      data: z.record(z.string(), z.unknown()).optional(),
    })
    .optional(),
})

const zGalleriaInputSpec = zBaseInputOptions.extend({
  type: z.literal('GALLERIA'),
  name: z.string(),
  isOptional: z.boolean().optional(),
  images: z.array(z.string()).optional(),
  options: z.object({ images: z.array(z.string()).optional() }).optional(),
})

const zColorsInputSpec = zBaseInputOptions.extend({
  type: z.literal('COLORS'),
  name: z.string(),
  isOptional: z.boolean().optional(),
  default: z.array(z.string()).optional(),
})

const zBoundingBoxesInputSpec = zBaseInputOptions.extend({
  type: z.literal('BOUNDING_BOXES'),
  name: z.string(),
  isOptional: z.boolean().optional(),
  default: z
    .array(
      z.object({
        x: z.number(),
        y: z.number(),
        width: z.number(),
        height: z.number(),
        metadata: z.object({
          type: z.enum(['obj', 'text']),
          text: z.string(),
          desc: z.string(),
          palette: z.array(z.string()),
        }),
      }),
    )
    .optional(),
  max_boxes: z.number().int().positive().optional(),
})

const zTextareaInputSpec = zBaseInputOptions.extend({
  type: z.literal('TEXTAREA'),
  name: z.string(),
  isOptional: z.boolean().optional(),
  rows: z.number().optional(),
  cols: z.number().optional(),
  default: z.string().optional(),
  options: z
    .object({
      rows: z.number().optional(),
      cols: z.number().optional(),
      default: z.string().optional(),
    })
    .optional(),
})

const zCurvePoint = z.tuple([z.number(), z.number()])

const zCurveData = z.object({
  points: z.array(zCurvePoint),
  interpolation: z.enum(['monotone_cubic', 'linear']),
})

const zCurveInputSpec = zBaseInputOptions.extend({
  type: z.literal('CURVE'),
  name: z.string(),
  isOptional: z.boolean().optional(),
  default: zCurveData.optional(),
})

const zRangeValue = z.object({
  min: z.number(),
  max: z.number(),
  midpoint: z.number().optional(),
})

const zRangeInputSpec = zBaseInputOptions.extend({
  type: z.literal('RANGE'),
  name: z.string(),
  isOptional: z.boolean().optional(),
  default: zRangeValue.optional(),
  display: z.enum(['plain', 'gradient', 'histogram']).optional(),
  gradient_stops: z.array(zColorStop).optional(),
  show_midpoint: z.boolean().optional(),
  midpoint_scale: z.enum(['linear', 'gamma']).optional(),
  value_min: z.number().optional(),
  value_max: z.number().optional(),
})

const zVideoEditValue = z.object({
  trim: z
    .object({
      start_time: z.number(),
      duration: z.number(),
    })
    .optional(),
  crop: z
    .object({
      x: z.number(),
      y: z.number(),
      width: z.number(),
      height: z.number(),
    })
    .optional(),
})

const zVideoEditInputSpec = zBaseInputOptions.extend({
  type: z.literal('VIDEO_EDIT'),
  name: z.string(),
  isOptional: z.boolean().optional(),
  features: z.array(z.enum(['trim', 'crop'])).optional(),
  default: zVideoEditValue.optional(),
})

const zVideoConcatInputSpec = zBaseInputOptions.extend({
  type: z.literal('VIDEO_CONCAT'),
  name: z.string(),
  isOptional: z.boolean().optional(),
  source: z.string(),
  default: z.object({ order: z.array(z.string()).optional() }).optional(),
})

const zResolutionPreviewInputSpec = zBaseInputOptions.extend({
  type: z.literal('RESOLUTION_PREVIEW'),
  name: z.string(),
  isOptional: z.boolean().optional(),
  ratio_widget: z.string().optional(),
  megapixels_widget: z.string().optional(),
  multiple_widget: z.string().optional(),
})

const zCustomInputSpec = zBaseInputOptions.extend({
  type: z.string(),
  name: z.string(),
  isOptional: z.boolean().optional(),
})

const zInputSpec = z.union([
  zIntInputSpec,
  zFloatInputSpec,
  zBooleanInputSpec,
  zStringInputSpec,
  zComboInputSpec,
  zColorInputSpec,
  zImageInputSpec,
  zImageCompareInputSpec,
  zBoundingBoxInputSpec,
  zMarkdownInputSpec,
  zChartInputSpec,
  zGalleriaInputSpec,
  zColorsInputSpec,
  zBoundingBoxesInputSpec,
  zTextareaInputSpec,
  zCurveInputSpec,
  zRangeInputSpec,
  zVideoEditInputSpec,
  zVideoConcatInputSpec,
  zResolutionPreviewInputSpec,
  zCustomInputSpec,
])

// Output specs
const zOutputSpec = z.object({
  index: z.number(),
  name: z.string(),
  type: z.string(),
  is_list: z.boolean(),
  options: z.array(z.any()).optional(),
  tooltip: z.string().optional(),
})

// Main node definition schema
export const zComfyNodeDef = z.object({
  inputs: z.record(z.string(), zInputSpec),
  outputs: z.array(zOutputSpec),
  hidden: z.record(z.string(), z.unknown()).optional(),

  name: z.string(),
  display_name: z.string(),
  description: z.string(),
  help: z.string().optional(),
  category: z.string(),
  output_node: z.boolean(),
  python_module: z.string(),
  deprecated: z.boolean().optional(),
  experimental: z.boolean().optional(),
  dev_only: z.boolean().optional(),
  api_node: z.boolean().optional(),
})

// Export types
type IntInputSpec = z.infer<typeof zIntInputSpec>
type FloatInputSpec = z.infer<typeof zFloatInputSpec>
type BooleanInputSpec = z.infer<typeof zBooleanInputSpec>
type StringInputSpec = z.infer<typeof zStringInputSpec>
export type ComboInputSpec = z.infer<typeof zComboInputSpec>
export type ColorInputSpec = z.infer<typeof zColorInputSpec>
export type ImageCompareInputSpec = z.infer<typeof zImageCompareInputSpec>
export type BoundingBoxInputSpec = z.infer<typeof zBoundingBoxInputSpec>
export type ChartInputSpec = z.infer<typeof zChartInputSpec>
export type GalleriaInputSpec = z.infer<typeof zGalleriaInputSpec>
export type ColorsInputSpec = z.infer<typeof zColorsInputSpec>
export type BoundingBoxesInputSpec = z.infer<typeof zBoundingBoxesInputSpec>
export type TextareaInputSpec = z.infer<typeof zTextareaInputSpec>
export type CurveInputSpec = z.infer<typeof zCurveInputSpec>
export type RangeInputSpec = z.infer<typeof zRangeInputSpec>
export type VideoEditInputSpec = z.infer<typeof zVideoEditInputSpec>
type VideoConcatInputSpec = z.infer<typeof zVideoConcatInputSpec>
export type ResolutionPreviewInputSpec = z.infer<
  typeof zResolutionPreviewInputSpec
>
export type CustomInputSpec = z.infer<typeof zCustomInputSpec>

export type InputSpec = z.infer<typeof zInputSpec>
export type OutputSpec = z.infer<typeof zOutputSpec>
export type ComfyNodeDef = z.infer<typeof zComfyNodeDef>

export const isIntInputSpec = (
  inputSpec: InputSpec,
): inputSpec is IntInputSpec => {
  return inputSpec.type === 'INT'
}

export const isFloatInputSpec = (
  inputSpec: InputSpec,
): inputSpec is FloatInputSpec => {
  return inputSpec.type === 'FLOAT'
}

export const isBooleanInputSpec = (
  inputSpec: InputSpec,
): inputSpec is BooleanInputSpec => {
  return inputSpec.type === 'BOOLEAN'
}

export const isStringInputSpec = (
  inputSpec: InputSpec,
): inputSpec is StringInputSpec => {
  return inputSpec.type === 'STRING'
}

export const isComboInputSpec = (
  inputSpec: InputSpec,
): inputSpec is ComboInputSpec => {
  return inputSpec.type === 'COMBO'
}

export const isChartInputSpec = (
  inputSpec: InputSpec,
): inputSpec is ChartInputSpec => {
  return inputSpec.type === 'CHART'
}

export const isColorInputSpec = (
  inputSpec: InputSpec,
): inputSpec is ColorInputSpec => {
  return inputSpec.type === 'COLOR'
}

export const isTextareaInputSpec = (
  inputSpec: InputSpec,
): inputSpec is TextareaInputSpec => {
  return inputSpec.type === 'TEXTAREA'
}

export const isGalleriaInputSpec = (
  inputSpec: InputSpec,
): inputSpec is GalleriaInputSpec => {
  return inputSpec.type === 'GALLERIA'
}

export const isVideoConcatInputSpec = (
  inputSpec: InputSpec,
): inputSpec is VideoConcatInputSpec => {
  return inputSpec.type === 'VIDEO_CONCAT'
}

export const isResolutionPreviewInputSpec = (
  inputSpec: InputSpec,
): inputSpec is ResolutionPreviewInputSpec => {
  return inputSpec.type === 'RESOLUTION_PREVIEW'
}
