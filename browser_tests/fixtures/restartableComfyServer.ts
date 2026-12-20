import type { Page, WebSocketRoute } from '@playwright/test'

import { comfyPageFixture } from '@e2e/fixtures/ComfyPage'
import type { ComfyNodeDef } from '@comfyorg/object-info-parser'
import { toNodeId } from '@comfyorg/graph-model/nodeId'

export const PROOF_NODE = 'BrowserProofNode'
const ADDED_INPUT = 'proof_mask'

type ServedPack = 'missing' | 'installed' | 'updated'

interface RestartableServer {
  pack: ServedPack
  objectInfoReads: () => number
  resetObjectInfoReads: () => void
  reconnect: () => Promise<void>
  restart: (pack: ServedPack) => Promise<void>
  proofNode: () => Promise<ProofNodeState>
}

interface ProofNodeState {
  type: string | undefined
  hasErrors: boolean
  hasStepsWidget: boolean
  hasAddedInput: boolean
  seed: unknown
}

function readProofNode(page: Page): Promise<ProofNodeState> {
  return page.evaluate(
    ({ nodeId, addedInput }) => {
      const node = window.app!.graph.getNodeById(nodeId)
      return {
        type: node?.type,
        hasErrors: node?.has_errors === true,
        hasStepsWidget:
          node?.widgets?.some((widget) => widget.name === 'steps') === true,
        hasAddedInput:
          node?.inputs.some((input) => input.name === addedInput) === true,
        seed: node?.widgets?.find((widget) => widget.name === 'seed')?.value,
      }
    },
    { nodeId: toNodeId(1), addedInput: ADDED_INPUT },
  )
}

function withProofPack(
  defs: Record<string, ComfyNodeDef>,
  pack: ServedPack,
): Record<string, ComfyNodeDef> {
  if (pack === 'missing') return defs
  const base = defs.KSampler
  const proof: ComfyNodeDef = {
    ...base,
    name: PROOF_NODE,
    display_name: 'Browser Proof Node',
  }
  if (pack === 'updated') {
    const { optional, ...input } = { ...base.input }
    proof.input = {
      ...input,
      optional: { ...optional, [ADDED_INPUT]: ['MASK', {}] },
    }
    if (base.input_order) {
      const { optional = [], ...order } = base.input_order
      proof.input_order = { ...order, optional: [...optional, ADDED_INPUT] }
    }
  }
  return { ...defs, [PROOF_NODE]: proof }
}

/**
 * Simulates a same-server reconnect or a restart by stamping a test-controlled
 * `server_boot_id` on the proxied socket's `feature_flags` reply.
 */
export const restartableServerTest = comfyPageFixture.extend<{
  initialPack: ServedPack
  server: RestartableServer
}>({
  initialPack: ['missing', { option: true }],
  server: [
    async ({ context, page, initialPack }, use) => {
      let bootId = 'browser-test-boot-1'
      let pack = initialPack
      let reads = 0
      let current: WebSocketRoute | undefined
      const waiters = new Set<(ws: WebSocketRoute) => void>()

      await context.routeWebSocket(/\/ws(\?|$)/, (ws) => {
        const upstream = ws.connectToServer()
        upstream.onMessage((message) => {
          if (typeof message !== 'string') return ws.send(message)
          const parsed: unknown = JSON.parse(message)
          if (
            parsed &&
            typeof parsed === 'object' &&
            Reflect.get(parsed, 'type') === 'feature_flags'
          ) {
            const data: unknown = Reflect.get(parsed, 'data')
            return ws.send(
              JSON.stringify({
                type: 'feature_flags',
                data: {
                  ...(data && typeof data === 'object' ? data : {}),
                  server_boot_id: bootId,
                },
              }),
            )
          }
          ws.send(message)
        })
        current = ws
        const pending = [...waiters]
        waiters.clear()
        for (const resolve of pending) resolve(ws)
      })

      await page.route('**/object_info', async (route) => {
        reads += 1
        const response = await route.fetch()
        const defs: Record<string, ComfyNodeDef> = await response.json()
        await route.fulfill({ response, json: withProofPack(defs, pack) })
      })

      async function dropSocket(beforeReconnect: () => void): Promise<void> {
        const socket = current
        if (!socket) throw new Error('ComfyUI socket is not open')
        const handshakeAfterReconnect = page.evaluateHandle(() => ({
          done: new Promise<void>((resolve) => {
            const api = window.app!.api
            api.addEventListener(
              'reconnected',
              () =>
                api.addEventListener('feature_flags', () => resolve(), {
                  once: true,
                }),
              { once: true },
            )
          }),
        }))
        const armed = await handshakeAfterReconnect
        const next = new Promise<WebSocketRoute>((resolve) =>
          waiters.add(resolve),
        )
        beforeReconnect()
        await socket.close()
        await next
        await armed.evaluate(({ done }) => done)
      }

      let bootCount = 1
      await use({
        get pack() {
          return pack
        },
        set pack(value) {
          pack = value
        },
        objectInfoReads: () => reads,
        resetObjectInfoReads: () => {
          reads = 0
        },
        reconnect: () => dropSocket(() => {}),
        restart: (nextPack) =>
          dropSocket(() => {
            bootCount += 1
            bootId = `browser-test-boot-${bootCount}`
            pack = nextPack
          }),
        proofNode: () => readProofNode(page),
      })
    },
    { auto: true },
  ],
})
