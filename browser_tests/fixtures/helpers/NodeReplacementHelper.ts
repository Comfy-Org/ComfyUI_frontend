import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import type { NodeReplacementResponse } from '@/platform/workflowErrors/nodeReplacement/types'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'

export async function setupNodeReplacement(
  comfyPage: ComfyPage,
  replacements: NodeReplacementResponse
): Promise<void> {
  await comfyPage.page.route(
    (url) => url.pathname.endsWith('/api/node_replacements'),
    (route) => route.fulfill({ json: replacements })
  )

  await comfyPage.page.addInitScript(() => {
    const proto = window.WebSocket.prototype
    const originalAdd = proto.addEventListener
    proto.addEventListener = function patchedAdd(
      this: WebSocket,
      type: string,
      listener: EventListenerOrEventListenerObject | null,
      options?: AddEventListenerOptions | boolean
    ) {
      if (type === 'message' && typeof listener === 'function') {
        const wrapped = function (this: WebSocket, event: Event) {
          const msgEvent = event as MessageEvent
          if (typeof msgEvent.data === 'string') {
            try {
              const msg = JSON.parse(msgEvent.data)
              if (
                msg &&
                msg.type === 'feature_flags' &&
                msg.data &&
                typeof msg.data === 'object'
              ) {
                msg.data.node_replacements = true
                const patched = new MessageEvent('message', {
                  data: JSON.stringify(msg),
                  origin: msgEvent.origin,
                  lastEventId: msgEvent.lastEventId
                })
                return listener.call(this, patched)
              }
            } catch {
              return listener.call(this, event)
            }
          }
          return listener.call(this, event)
        }
        return originalAdd.call(this, type, wrapped, options)
      }
      return originalAdd.call(
        this,
        type,
        listener as EventListenerOrEventListenerObject,
        options
      )
    }
  })

  await comfyPage.workflow.reloadAndWaitForApp()
  await expect
    .poll(() =>
      comfyPage.page.evaluate(() =>
        window.app!.api.getServerFeature('node_replacements', false)
      )
    )
    .toBe(true)
}

/** Registers E2E_Slider and its compatible stand-in, as a pack and the
 * ComfyCompatibilityNodes pack would. */
export async function registerCompatibleSliders(
  comfyPage: ComfyPage
): Promise<void> {
  const definitions = [
    ['E2E_Slider', 'custom_nodes.e2e-sliders'],
    ['E2E_Slider (Compat)', 'custom_nodes.ComfyCompatibilityNodes']
  ].map(([name, python_module]): ComfyNodeDef => ({
    name,
    display_name: name,
    description: '',
    category: 'utils',
    output_node: false,
    python_module,
    input: {
      required: {
        value: ['FLOAT', { default: 0.5, min: 0, max: 1, step: 0.01 }]
      }
    },
    output: ['FLOAT']
  }))
  await comfyPage.page.evaluate(async (defs) => {
    for (const def of defs) await window.app!.registerNodeDef(def.name, def)
  }, definitions)
}

export function getSwapNodesGroup(page: Page): Locator {
  return page.getByTestId(TestIds.dialogs.swapNodesGroup)
}

export function getDeprecatedNodesGroup(page: Page): Locator {
  return page.getByTestId(TestIds.dialogs.deprecatedNodesGroup)
}
