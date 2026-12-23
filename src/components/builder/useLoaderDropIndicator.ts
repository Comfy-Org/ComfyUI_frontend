import { parseWidgetId } from '@comfyorg/graph-model/widgetId'
import type { WidgetId } from '@comfyorg/graph-model/widgetId'

import type { LGraphNode } from '@/lib/litegraph/src/LGraphNode'
import { iconForMediaType } from '@/platform/assets/utils/mediaIconUtil'
import { guestShareFileUrl } from '@/platform/cloud/signedOutPreview/signedOutPreview'
import { appendCloudResParam } from '@/platform/distribution/cloudPreviewUtil'
import { api } from '@/scripts/api'
import { useApp } from '@/scripts/appInstance'
import type { useWidgetValueStore } from '@/stores/widgetValueStore'
import {
  extractWidgetStringValue,
  parseImageWidgetValue,
} from '@/utils/imageUtil'

type LoaderMediaType = 'image' | 'video' | 'audio'

export interface LoaderDropIndicator {
  iconClass: string
  mediaUrl: string | undefined
  mediaType: LoaderMediaType
  label: string | undefined
  onClick: () => void
  onMaskEdit: (() => void) | undefined
}

interface LoaderMediaConfig {
  filenameWidgetName: string
  mediaType: LoaderMediaType
  labelKey: string
}

const LOADER_MEDIA_CONFIG: Partial<Record<string, LoaderMediaConfig>> = {
  LoadImage: {
    filenameWidgetName: 'image',
    mediaType: 'image',
    labelKey: 'linearMode.dragAndDropImage',
  },
  LoadVideo: {
    filenameWidgetName: 'file',
    mediaType: 'video',
    labelKey: 'linearMode.dragAndDropVideo',
  },
  LoadAudio: {
    filenameWidgetName: 'audio',
    mediaType: 'audio',
    labelKey: 'linearMode.dragAndDropAudio',
  },
}

function buildMediaUrl(
  mediaType: LoaderMediaType,
  filename: string,
  subfolder: string,
  type: string,
  previewRevision?: (filename: string) => number,
) {
  if (!filename) return undefined
  const guestUrl = guestShareFileUrl(filename)
  if (guestUrl) return guestUrl

  const params = new URLSearchParams({ filename, subfolder, type })
  appendCloudResParam(params, filename)
  const revision = previewRevision?.(filename)
  if (revision) params.set('template_input_revision', String(revision))
  const previewParam =
    mediaType === 'image' ? useApp().getPreviewFormatParam() : ''
  return api.apiURL(`/view?${params}${previewParam}`)
}

export function getLoaderDropIndicator(
  node: LGraphNode,
  id: WidgetId,
  options: {
    mobile: boolean
    label: (key: string) => string
    onMaskEdit: (node: LGraphNode) => void
    widgetValueStore: Pick<ReturnType<typeof useWidgetValueStore>, 'getWidget'>
    previewRevision?: (filename: string) => number
  },
): LoaderDropIndicator | undefined {
  const config = LOADER_MEDIA_CONFIG[node.type]
  if (!config) return undefined
  if (parseWidgetId(id).name !== config.filenameWidgetName) return undefined

  const stringValue = extractWidgetStringValue(
    options.widgetValueStore.getWidget(id)?.value,
  )
  const { filename, subfolder, type } = stringValue
    ? parseImageWidgetValue(stringValue)
    : { filename: '', subfolder: '', type: 'input' }

  const mediaUrl = buildMediaUrl(
    config.mediaType,
    filename,
    subfolder,
    type,
    options.previewRevision,
  )

  return {
    iconClass: iconForMediaType(config.mediaType),
    mediaUrl,
    mediaType: config.mediaType,
    label: options.mobile ? undefined : options.label(config.labelKey),
    onClick: () =>
      node.widgets?.find((w) => w.name === 'upload')?.callback?.(undefined),
    onMaskEdit:
      config.mediaType === 'image' && mediaUrl
        ? () => options.onMaskEdit(node)
        : undefined,
  }
}
