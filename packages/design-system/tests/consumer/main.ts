import Card from '@comfyorg/design-system/card/Card'
import DotSpinner from '@comfyorg/design-system/common/DotSpinner'
import ZoomPane from '@comfyorg/design-system/media/ZoomPane'

import '@comfyorg/design-system/components.css'
import { createApp, h } from 'vue'

import './style.css'

createApp({
  render: () =>
    h(Card, { surface: 'secondary' }, () => [
      h('h1', 'Packed consumer'),
      h(DotSpinner),
      h(ZoomPane, {
        natural: { width: 320, height: 180 },
        viewport: { width: 640, height: 480 },
        view: { x: 10, y: 20, zoom: 2 },
      }),
    ]),
}).mount('#app')
