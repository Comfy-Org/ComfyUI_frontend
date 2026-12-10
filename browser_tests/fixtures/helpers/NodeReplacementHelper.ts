import type { Locator, Page } from '@playwright/test'
import { expect } from '@playwright/test'

import type { ComfyPage } from '@e2e/fixtures/ComfyPage'
import { TestIds } from '@e2e/fixtures/selectors'
import type { NodeReplacementResponse } from '@/platform/workflowErrors/nodeReplacement/types'
import type { ObjectInfoResponse } from '@comfyorg/object-info-parser'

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

/** Adds E2E_Slider and its compatible stand-in to `/object_info`, as an
 * installed pack and the ComfyCompatibilityNodes pack would. */
export function addCompatibleSliders(objectInfo: ObjectInfoResponse): void {
  for (const [name, python_module] of [
    ['E2E_Slider', 'custom_nodes.e2e-sliders'],
    ['E2E_Slider (Compat)', 'custom_nodes.ComfyCompatibilityNodes']
  ])
    objectInfo[name] = {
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
      output: ['FLOAT'],
      output_is_list: [false],
      output_name: ['FLOAT']
    }
}

export function getSwapNodesGroup(page: Page): Locator {
  return page.getByTestId(TestIds.dialogs.swapNodesGroup)
}

export function getDeprecatedNodesGroup(page: Page): Locator {
  return page.getByTestId(TestIds.dialogs.deprecatedNodesGroup)
}

const NODE_CLASS_WIDGET_TEST_ID = 'node-class-widget'

/**
 * Gives every node of `classes` a DOM widget named `nodeClass` that shows its
 * class, and hides the outputs of `outputsHiddenOn`, for nodes created later.
 */
export async function registerNodeClassWidget(
  comfyPage: ComfyPage,
  classes: string[],
  outputsHiddenOn: string
): Promise<void> {
  await comfyPage.page.evaluate(
    ({ classes, outputsHiddenOn, testId }) => {
      window.app!.registerExtension({
        name: 'test.nodeReplacement.nodeClassWidget',
        nodeCreated(node) {
          if (!node.comfyClass || !classes.includes(node.comfyClass)) return
          if (node.comfyClass === outputsHiddenOn) node.hideOutputImages = true
          const element = document.createElement('div')
          element.dataset.testid = testId
          element.textContent = node.comfyClass
          node.addDOMWidget('nodeClass', 'nodeClass', element)
        }
      })
    },
    { classes, outputsHiddenOn, testId: NODE_CLASS_WIDGET_TEST_ID }
  )
}

export function getNodeClassWidget(vueNode: Locator): Locator {
  return vueNode.getByTestId(NODE_CLASS_WIDGET_TEST_ID)
}
