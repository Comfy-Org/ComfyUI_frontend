import { fromAny, fromPartial } from '@total-typescript/shoehorn'
import { describe, expect, it, onTestFinished, vi } from 'vitest'

import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import type { LGraphCanvas } from '@/lib/litegraph/src/litegraph'
import { createTestExtApiHost } from '@/platform/extApi/__tests__/testing'
import { app } from '@/scripts/app'

import { createNodeApiHost, useNodeApiHost } from './nodeApiHost'
import { createPackIdentities } from './packIdentity'
import { createNodeApiRuntime } from './runtime'
import type { VersionHost } from './shared/versionHost'
import { joinedV4Handles, servedApi } from './v4/__tests__/publishedApi'
import { moduleUrl, TEST_PACK } from './v4/__tests__/testPack'

function showOnCanvas(graph: LGraph) {
  const previousCanvas = app.canvasOrUndefined
  onTestFinished(() => {
    Reflect.set(app, 'canvasInternal', previousCanvas)
  })
  app.canvas = fromPartial<LGraphCanvas>({ graph })
}

function graphWithOneNode(): LGraph {
  const graph = new LGraph()
  graph.add(new LGraphNode('Kept'))
  showOnCanvas(graph)
  return graph
}

function recordingVersion() {
  const heard: [string, unknown[]][] = []
  const version = fromAny<VersionHost, object>(
    new Proxy(
      {},
      {
        get:
          (_target, call) =>
          (...given: unknown[]) =>
            heard.push([String(call), given])
      }
    )
  )
  return { heard, version }
}

function hostOver(version: VersionHost) {
  const { runtime, failures, deprecations } = createTestExtApiHost()
  const join = vi.fn(async () => ({
    version,
    runtime: createNodeApiRuntime(
      createPackIdentities(() => 'https://comfy.test/extensions/').identify,
      runtime
    )
  }))
  return {
    join,
    host: createNodeApiHost(join),
    runtime,
    failures,
    deprecations
  }
}

describe('the node API host', () => {
  it('reports live canvas interaction through the served module', async () => {
    const comfy = await servedApi()
    expect(comfy.isInteracting()).toBe(false)
    const linkConnector = { isConnecting: true }
    useNodeApiHost().provideCanvas(
      fromPartial({
        canvas: () => fromPartial<LGraphCanvas>({ linkConnector })
      })
    )
    expect(comfy.isInteracting()).toBe(true)
    linkConnector.isConnecting = false
    expect(comfy.isInteracting()).toBe(false)
  })

  it('joins no runtime while no pack loads the node API', async () => {
    const { version, heard } = recordingVersion()
    const { join, host } = hostOver(version)

    host.provideCanvas(fromAny('canvas'))
    host.providePacks([TEST_PACK])
    host.publish()
    host.markReady()
    host.beginDocument()
    host.queue.promptsAccepted('graph', 1, [{ promptId: 'p', nodeCount: 1 }])

    expect(join).not.toHaveBeenCalled()
    expect(heard).toEqual([])
    expect(host.frontendExecution.omittedInputs(fromAny({}))).toEqual([])
    await expect(
      host.importWorkflowFile(new File(['bytes'], 'a.bin'))
    ).resolves.toBeUndefined()
  })

  it('replays the canvas, the packs, the startup and readiness to the runtime when a pack first loads the node API', async () => {
    const { version, heard } = recordingVersion()
    const { host } = hostOver(version)
    host.provideCanvas(fromAny('canvas'))
    host.providePacks([TEST_PACK])
    host.publish()
    host.markReady()

    await host.load('v4')

    expect(heard).toEqual([
      ['provideCanvas', ['canvas']],
      ['providePacks', [[TEST_PACK]]],
      ['publish', []],
      ['markReady', []]
    ])
  })

  it('replays no readiness from an earlier startup', async () => {
    const { version, heard } = recordingVersion()
    const { host } = hostOver(version)
    host.publish()
    host.markReady()
    host.publish()

    await host.load('v4')

    expect(heard).toEqual([['publish', []]])
  })

  it('joins the runtime once, and gives every import of a version the same comfy', async () => {
    const { version } = recordingVersion()
    const { join, host } = hostOver(version)

    const [first, second] = await Promise.all([
      host.load('v4'),
      host.load('v4')
    ])

    expect(second).toBe(first)
    expect(await host.load('v4')).toBe(first)
    expect(join).toHaveBeenCalledOnce()
  })

  it('keeps monkey-patch helpers off the official API and scopes them to a live pack', async () => {
    const { host, runtime, join } = hostOver(recordingVersion().version)
    const migration = await host.load('v4_migration')
    const comfy = await host.load('v4')
    const meta = { url: 'https://comfy.test/extensions/port/main.js' }
    const ctx = comfy.registerPack(meta)
    const def = { id: 'port', nodeTypes: ['OldNode'], resolve: () => undefined }
    const register = migration.registerLegacyVirtualResolver

    expect(join).toHaveBeenCalledOnce()
    expect(Object.isFrozen(migration)).toBe(true)
    expect(comfy).not.toHaveProperty('migration')
    expect(ctx).not.toHaveProperty('migration')
    expect(ctx.queue).not.toHaveProperty('registerLegacyVirtualResolver')
    expect(ctx.queue.registerPromptTransform).toBeTypeOf('function')
    register(comfy.registerPack({ url: 'https://comfy.test/core.js' }), def)()
    register({ ...ctx }, def)
    expect(runtime.promptPipeline.hasLegacyVirtualResolvers()).toBe(false)

    const stop = register(ctx, def)
    expect(runtime.promptPipeline.listDeprecatedResolvers()).toEqual([
      { packId: ctx.pack.id, id: def.id, nodeTypes: ['OldNode'] }
    ])
    stop()
    stop()
    expect(runtime.promptPipeline.hasLegacyVirtualResolvers()).toBe(false)
    register(ctx, def)
    runtime.deactivatePack(ctx.pack.id)
    const next = comfy.registerPack(meta)
    register(ctx, def)
    expect(runtime.promptPipeline.hasLegacyVirtualResolvers()).toBe(false)
    register(next, def)
    expect(runtime.promptPipeline.hasLegacyVirtualResolvers()).toBe(true)
  })

  it('rejects malformed migration definitions before changing the prompt pipeline', async () => {
    const { host, runtime, failures, deprecations } = hostOver(
      recordingVersion().version
    )
    const comfy = await host.load('v4')
    const ctx = comfy.registerPack({
      url: 'https://comfy.test/extensions/port/main.js'
    })
    const migration = await host.load('v4_migration')
    const def = { id: 'port', nodeTypes: ['OldNode'], resolve: () => undefined }
    for (const bad of [
      null,
      { ...def, id: '' },
      { ...def, nodeTypes: [42] },
      { ...def, resolve: 1 }
    ]) {
      const dispose = migration.registerLegacyVirtualResolver(ctx, fromAny(bad))
      expect(runtime.promptPipeline.hasLegacyVirtualResolvers()).toBe(false)
      dispose()
    }
    expect(runtime.promptPipeline.hasLegacyVirtualResolvers()).toBe(false)
    expect(failures.map((failure) => failure.area)).toEqual(
      Array(4).fill('v4_migration.registerLegacyVirtualResolver')
    )
    expect(deprecations).toHaveLength(0)
    migration.registerLegacyVirtualResolver(ctx, def)
    def.nodeTypes.length = 0
    expect(
      runtime.promptPipeline.listDeprecatedResolvers()[0]?.nodeTypes
    ).toEqual(['OldNode'])
    expect(deprecations).toHaveLength(1)
  })

  it('refuses a version it does not serve, and joins no runtime for it', async () => {
    const { version } = recordingVersion()
    const { join, host } = hostOver(version)

    await expect(host.load('v5')).rejects.toThrow(TypeError)
    expect(join).not.toHaveBeenCalled()
  })

  it('installs its loader under the shared symbol when it publishes', () => {
    const { version } = recordingVersion()
    const { host } = hostOver(version)
    const loader = Symbol.for('comfyui.nodeApi')
    onTestFinished(() => {
      Reflect.deleteProperty(globalThis, loader)
    })

    host.publish()

    expect(Reflect.get(globalThis, loader)).toBe(host.load)
  })

  it.for([
    { call: 'provideCanvas', args: ['canvas'] },
    { call: 'publish', args: [] },
    { call: 'markReady', args: [] },
    { call: 'providePacks', args: [[]] },
    { call: 'endDocument', args: ['graph'] },
    { call: 'loadEnded', args: [] },
    { call: 'beginDocument', args: [] },
    { call: 'startHistoryRestore', args: ['graph'] },
    { call: 'beforeHistoryRestore', args: ['graph', { nodes: [] }] },
    { call: 'afterHistoryRestore', args: ['graph'] },
    { call: 'deliverPreview', args: ['root', '3', 'blob'] }
  ] as const)(
    'hands $call to the joined runtime with its arguments',
    async ({ call, args }) => {
      const { version, heard } = recordingVersion()
      const { host } = hostOver(version)
      await host.load('v4')

      Reflect.apply(host[call], host, args)

      expect(heard).toEqual([[call, args]])
    }
  )

  it('hands the queue’s calls, the prompt’s nodes and the omitted inputs to the joined runtime', async () => {
    const heard: string[] = []
    const { host } = hostOver(
      fromPartial<VersionHost>({
        queue: {
          promptSubmitted: (...args) => heard.push(args.join(' ')),
          promptRejected: () => heard.push('rejected'),
          queueSettled: () => heard.push('settled')
        },
        frontendExecution: {
          adoptNodes: () => heard.push('adopted'),
          omittedInputs: () => ['a']
        }
      })
    )
    await host.load('v4')

    host.queue.promptsAccepted('graph', 1, [{ promptId: 'p', nodeCount: 2 }])
    host.queue.promptRejected('graph')
    host.queue.queueSettled()
    host.frontendExecution.adoptNodes(fromAny(new Map()))

    expect(heard).toEqual(['1 p 2', 'rejected', 'settled', 'adopted'])
    expect(host.frontendExecution.omittedInputs(fromAny({}))).toEqual(['a'])
  })
})

describe("the app's node API host", () => {
  it("retires V4's handles when a document begins, and when the host freezes it to load another", async () => {
    const graph = graphWithOneNode()
    const comfy = await joinedV4Handles()
    const begun = comfy.graph.nodes()[0]
    useNodeApiHost().beginDocument()
    const ended = comfy.graph.nodes()[0]

    useNodeApiHost().endDocument(graph)

    expect([begun.isDeleted, ended.isDeleted]).toEqual([true, true])
  })

  it('sets aside handles to a node a restore lacks, and retires them when another node takes its id', async () => {
    const graph = graphWithOneNode()
    const comfy = await joinedV4Handles()
    const node = comfy.graph.nodes()[0]
    const [outgoing] = graph.nodes
    const host = useNodeApiHost()

    host.beforeHistoryRestore(graph, { id: graph.id, nodes: [] })
    graph.remove(outgoing)
    const newcomer = new LGraphNode('Newcomer')
    newcomer.id = outgoing.id
    graph.add(newcomer)
    const during = node.getTitle()
    host.afterHistoryRestore(graph)

    expect(during).toBeUndefined()
    expect(node.isDeleted).toBe(true)
    expect(comfy.graph.nodes()[0]?.getTitle()).toBe('Newcomer')
  })

  it('gives the served comfy the packs the backend verified before any pack loaded it', async () => {
    useNodeApiHost().providePacks([{ ...TEST_PACK, version: '2.0.0' }])

    const comfy = await servedApi()

    expect(
      comfy.registerPack({ url: moduleUrl(TEST_PACK.segment) }).pack
    ).toEqual({ id: TEST_PACK.id, version: '2.0.0' })
  })

  it("reads a file with V4's importers", async () => {
    const comfy = await joinedV4Handles()
    onTestFinished(
      comfy.workflow.registerImporter({
        id: 'Current.reader',
        maxBytes: 1024,
        parse: () => ({ workflow: { version: 1 } })
      })
    )

    await expect(
      useNodeApiHost().importWorkflowFile(new File(['bytes'], 'a.bin'))
    ).resolves.toEqual({ workflow: { version: 1 } })
  })
})
