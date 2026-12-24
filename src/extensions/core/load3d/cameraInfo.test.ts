import {
  deriveWidgetVisibility,
  isWidgetVisibleOnSurface,
} from '@comfyorg/graph-model/widgetVisibility'
import { LGraphNode } from '@comfyorg/litegraph/litegraph'
import { fromPartial } from '@total-typescript/shoehorn'
import { assert, describe, expect, it } from 'vitest'

import type { ComfyApp } from '@/scripts/app'

import { load3dWidgets } from './load3dWidgets'

describe('Comfy.CreateCameraInfo extension', () => {
  it('keeps the viewport out of the properties panel', async () => {
    const node = new LGraphNode('CreateCameraInfo')
    load3dWidgets.CAMERA_INFO_STATE(
      node,
      'camera_info_state',
      ['CAMERA_INFO_STATE', {}],
      fromPartial<ComfyApp>({}),
    )
    const widget = node.widgets?.find(
      ({ name }) => name === 'camera_info_state',
    )
    assert.exists(widget, 'camera_info_state widget was not added')
    const visibility = widget.visibility ?? deriveWidgetVisibility(widget)

    expect(widget.type).toBe('cameraInfo')
    expect(
      isWidgetVisibleOnSurface(visibility, 'panel', { showAdvanced: true }),
    ).toBe(false)
  })
})
