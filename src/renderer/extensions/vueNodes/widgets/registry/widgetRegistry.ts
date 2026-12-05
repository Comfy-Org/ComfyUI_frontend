/**
 * Widget type registry and component mapping for Vue-based widgets
 */
import { defineAsyncComponent } from 'vue'
import type { Component } from 'vue'
import type { WidgetSizing } from '@comfyorg/graph-model/widgets'

import WidgetLegacy from '@/renderer/extensions/vueNodes/widgets/components/WidgetLegacy.vue'

const WidgetButton = defineAsyncComponent(
  () =>
    import('@/renderer/extensions/vueNodes/widgets/components/WidgetButton.vue')
)
const WidgetInputText = defineAsyncComponent(
  () =>
    import('@/renderer/extensions/vueNodes/widgets/components/WidgetInputText.vue')
)
const WidgetInputNumber = defineAsyncComponent(
  () =>
    import('@/renderer/extensions/vueNodes/widgets/components/WidgetInputNumber.vue')
)
const WidgetToggleSwitch = defineAsyncComponent(
  () =>
    import('@/renderer/extensions/vueNodes/widgets/components/WidgetToggleSwitch.vue')
)
const WidgetSelect = defineAsyncComponent(
  () =>
    import('@/renderer/extensions/vueNodes/widgets/components/WidgetSelect.vue')
)
const WidgetColorPicker = defineAsyncComponent(
  () =>
    import('@/renderer/extensions/vueNodes/widgets/components/WidgetColorPicker.vue')
)
const WidgetTextarea = defineAsyncComponent(
  () =>
    import('@/renderer/extensions/vueNodes/widgets/components/WidgetTextarea.vue')
)
const WidgetChart = defineAsyncComponent(
  () =>
    import('@/renderer/extensions/vueNodes/widgets/components/WidgetChart.vue')
)
const WidgetImageCompare = defineAsyncComponent(
  () =>
    import('@/renderer/extensions/vueNodes/widgets/components/WidgetImageCompare.vue')
)
const WidgetGalleria = defineAsyncComponent(
  () =>
    import('@/renderer/extensions/vueNodes/widgets/components/WidgetGalleria.vue')
)
const WidgetMarkdown = defineAsyncComponent(
  () =>
    import('@/renderer/extensions/vueNodes/widgets/components/WidgetMarkdown.vue')
)
const WidgetTextPreview = defineAsyncComponent(
  () =>
    import('@/renderer/extensions/vueNodes/widgets/components/WidgetTextPreview.vue')
)
const ChatWidget = defineAsyncComponent(
  () => import('@/renderer/extensions/embeddedChat/ChatWidget.vue')
)
const WidgetRecordAudio = defineAsyncComponent(
  () =>
    import('@/renderer/extensions/vueNodes/widgets/components/WidgetRecordAudio.vue')
)
const AudioPreviewPlayer = defineAsyncComponent(
  () =>
    import('@/renderer/extensions/vueNodes/widgets/components/audio/AudioPreviewPlayer.vue')
)
const Load3D = defineAsyncComponent(
  () => import('@/extensions/core/load3d/components/Load3D.vue')
)
const Load3DAdvanced = defineAsyncComponent(
  () => import('@/extensions/core/load3d/components/Load3DAdvanced.vue')
)
const CameraInfo = defineAsyncComponent(
  () => import('@/extensions/core/load3d/components/cameraInfo/CameraInfo.vue')
)
const CameraAngle = defineAsyncComponent(
  () =>
    import('@/extensions/core/load3d/components/cameraAngle/CameraAngle.vue')
)
const LightInfo = defineAsyncComponent(
  () => import('@/extensions/core/load3d/components/lightInfo/LightInfo.vue')
)
const WidgetImageCrop = defineAsyncComponent(
  () => import('@/components/imagecrop/WidgetImageCrop.vue')
)
const WidgetBoundingBox = defineAsyncComponent(
  () => import('@/components/boundingbox/WidgetBoundingBox.vue')
)
const WidgetCurve = defineAsyncComponent(
  () => import('@/components/curve/WidgetCurve.vue')
)
const WidgetPainter = defineAsyncComponent(
  () => import('@/renderer/extensions/painter/components/WidgetPainter.vue')
)
const WidgetCompositor = defineAsyncComponent(
  () =>
    import('@/renderer/extensions/layerEditor/compositor/WidgetCompositor.vue')
)
const WidgetRange = defineAsyncComponent(
  () => import('@/components/range/WidgetRange.vue')
)
const WidgetBoundingBoxes = defineAsyncComponent(
  () => import('@/components/boundingBoxes/WidgetBoundingBoxes.vue')
)
const WidgetVideoEdit = defineAsyncComponent(
  () => import('@/components/videoEdit/WidgetVideoEdit.vue')
)
const WidgetVideoConcat = defineAsyncComponent(
  () => import('@/components/videoConcat/WidgetVideoConcat.vue')
)
const WidgetColors = defineAsyncComponent(
  () => import('@/components/palette/WidgetColors.vue')
)
const WidgetResolutionPreview = defineAsyncComponent(
  () =>
    import('@/renderer/extensions/vueNodes/widgets/components/WidgetResolutionPreview.vue')
)

export const FOR_TESTING = {
  WidgetButton,
  WidgetColorPicker,
  WidgetInputNumber,
  WidgetInputText,
  WidgetMarkdown,
  WidgetSelect,
  WidgetTextarea,
  WidgetToggleSwitch
} as const

interface WidgetDefinition {
  component: Component
  aliases: string[]
  essential: boolean
}

const coreWidgetDefinitions: Array<[string, WidgetDefinition]> = [
  [
    'dynamic_group_row',
    {
      component: defineAsyncComponent(
        () =>
          import('@/renderer/extensions/vueNodes/widgets/components/WidgetDynamicGroupRow.vue')
      ),
      aliases: [],
      essential: false
    }
  ],
  [
    'button',
    { component: WidgetButton, aliases: ['BUTTON'], essential: false }
  ],
  [
    'string',
    {
      component: WidgetInputText,
      aliases: ['STRING', 'text'],
      essential: false
    }
  ],
  ['int', { component: WidgetInputNumber, aliases: ['INT'], essential: true }],
  [
    'float',
    {
      component: WidgetInputNumber,
      aliases: ['FLOAT', 'number', 'slider', 'gradientslider'],
      essential: true
    }
  ],
  [
    'boolean',
    {
      component: WidgetToggleSwitch,
      aliases: ['BOOLEAN', 'toggle'],
      essential: true
    }
  ],
  [
    'combo',
    { component: WidgetSelect, aliases: ['COMBO', 'asset'], essential: true }
  ],
  [
    'color',
    { component: WidgetColorPicker, aliases: ['COLOR'], essential: false }
  ],
  [
    'textarea',
    {
      component: WidgetTextarea,
      aliases: ['TEXTAREA', 'multiline', 'customtext'],
      essential: false
    }
  ],
  ['chart', { component: WidgetChart, aliases: ['CHART'], essential: false }],
  [
    'imagecompare',
    {
      component: WidgetImageCompare,
      aliases: ['IMAGECOMPARE'],
      essential: false
    }
  ],
  [
    'galleria',
    { component: WidgetGalleria, aliases: ['GALLERIA'], essential: false }
  ],
  [
    'markdown',
    {
      component: WidgetMarkdown,
      aliases: ['MARKDOWN', 'progressText'],
      essential: false
    }
  ],
  [
    'textPreview',
    {
      component: WidgetTextPreview,
      aliases: ['TEXT_PREVIEW'],
      essential: false
    }
  ],
  ['chat', { component: ChatWidget, aliases: [], essential: false }],
  ['legacy', { component: WidgetLegacy, aliases: [], essential: true }],
  [
    'audiorecord',
    {
      component: WidgetRecordAudio,
      aliases: ['AUDIO_RECORD', 'AUDIORECORD'],
      essential: false
    }
  ],
  [
    'audioUI',
    {
      component: AudioPreviewPlayer,
      aliases: ['AUDIOUI', 'AUDIO_UI'],
      essential: false
    }
  ],
  ['load3D', { component: Load3D, aliases: ['LOAD_3D'], essential: false }],
  [
    'load3DAdvanced',
    {
      component: Load3DAdvanced,
      aliases: ['LOAD_3D_ADVANCED'],
      essential: false
    }
  ],
  [
    'cameraInfo',
    {
      component: CameraInfo,
      aliases: ['CAMERA_INFO_STATE'],
      essential: false
    }
  ],
  [
    'cameraAngle',
    {
      component: CameraAngle,
      aliases: ['CAMERA_ANGLE_VIEW'],
      essential: false
    }
  ],
  [
    'lightinfo',
    {
      component: LightInfo,
      aliases: ['LIGHT_INFO_PREVIEW', 'lightInfo'],
      essential: false
    }
  ],
  [
    'imagecrop',
    {
      component: WidgetImageCrop,
      aliases: ['IMAGECROP'],
      essential: false
    }
  ],
  [
    'boundingbox',
    {
      component: WidgetBoundingBox,
      aliases: ['BOUNDING_BOX'],
      essential: false
    }
  ],
  [
    'curve',
    {
      component: WidgetCurve,
      aliases: ['CURVE'],
      essential: false
    }
  ],
  [
    'painter',
    {
      component: WidgetPainter,
      aliases: ['PAINTER'],
      essential: false
    }
  ],
  [
    'compositor',
    {
      component: WidgetCompositor,
      aliases: ['COMPOSITOR'],
      essential: false
    }
  ],
  [
    'range',
    {
      component: WidgetRange,
      aliases: ['RANGE'],
      essential: false
    }
  ],
  [
    'boundingboxes',
    {
      component: WidgetBoundingBoxes,
      aliases: ['BOUNDING_BOXES'],
      essential: false
    }
  ],
  [
    'videoedit',
    {
      component: WidgetVideoEdit,
      aliases: ['VIDEO_EDIT'],
      essential: false
    }
  ],
  [
    'videoconcat',
    {
      component: WidgetVideoConcat,
      aliases: ['VIDEO_CONCAT'],
      essential: false
    }
  ],
  [
    'colors',
    {
      component: WidgetColors,
      aliases: ['COLORS'],
      essential: false
    }
  ],
  [
    'resolutionpreview',
    {
      component: WidgetResolutionPreview,
      aliases: ['RESOLUTION_PREVIEW'],
      essential: false
    }
  ]
]

// Build lookup maps
const widgets = new Map<string, WidgetDefinition>()
const aliasMap = new Map<string, string>()

for (const [type, def] of coreWidgetDefinitions) {
  widgets.set(type, def)
  for (const alias of def.aliases) {
    aliasMap.set(alias, type)
  }
}

import { getEcsWidgetRenderer } from '@/platform/extApiEcs/registryAccess'
import WidgetExtEcsAttachedHost from '@/renderer/extensions/vueNodes/widgets/components/WidgetExtEcsAttachedHost.vue'

// Utility functions
const getCanonicalType = (type: string): string => aliasMap.get(type) || type

export const getComponent = (type: string): Component | null => {
  const canonicalType = getCanonicalType(type)
  const core = widgets.get(canonicalType)?.component
  if (core) return core
  return getEcsWidgetRenderer(type) ? WidgetExtEcsAttachedHost : null
}

export const isEssential = (type: string): boolean => {
  const canonicalType = getCanonicalType(type)
  return widgets.get(canonicalType)?.essential || false
}

const EXPANDING_TYPES = [
  'textarea',
  'markdown',
  'textPreview',
  'chat',
  'load3D',
  'load3DAdvanced',
  'cameraInfo',
  'cameraAngle',
  'lightinfo',
  'curve',
  'painter',
  'compositor',
  'imagecompare',
  'range',
  'boundingboxes',
  'videoedit',
  'videoconcat'
] as const

export function shouldExpand(type: string, sizing?: WidgetSizing): boolean {
  if (sizing) return sizing.kind === 'growable'
  const ecsRenderer = getEcsWidgetRenderer(type)
  if (ecsRenderer) return ecsRenderer.contribution.sizing?.grow === true
  const canonicalType = getCanonicalType(type)
  return EXPANDING_TYPES.includes(
    canonicalType as (typeof EXPANDING_TYPES)[number]
  )
}
