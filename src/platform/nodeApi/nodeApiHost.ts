import { once } from 'es-toolkit'
import { defineStore } from 'pinia'

import type { V4Migration } from '@/platform/extApi/v4Migration'
import type { Comfy } from '@/platform/extApi/types'
import {
  extPromptStages,
  notifyExtQueueAfterRun,
  notifyExtQueueRejected,
  tryExtImportWorkflow
} from '@/platform/extApi/registryAccess'
import type { PromptBuildHooks } from '@/utils/executionUtil'

import type { NodeApiRuntime } from './runtime'
import type { CanvasSource } from './shared/canvasSource'
import { beginRestore, endRestore, holdDocument } from './shared/identities'
import type {
  ImportedWorkflow,
  ServedPack,
  VersionHost
} from './shared/versionHost'
import { VERSION_LIST } from './versionList'
import type { VersionName } from './versionList'
import { V4_MIGRATION } from './versionNames'

/** A prompt the backend accepted in one run call. */
export interface AcceptedPrompt {
  readonly promptId: string
  readonly nodeCount: number
}

interface JoinedRuntime {
  readonly version: VersionHost
  readonly runtime: NodeApiRuntime
}

const NODE_API_LOADER = Symbol.for('comfyui.nodeApi')

function isVersionName(name: string): name is VersionName {
  return Object.hasOwn(VERSION_LIST, name)
}

async function joinRuntime(): Promise<JoinedRuntime> {
  const [
    { useComfyApiStore },
    { createNodeApiRuntime },
    { getSharedExtensionRuntime }
  ] = await Promise.all([
    import('./v4/comfyApiStore'),
    import('./runtime'),
    import('@/platform/extApi/loader')
  ])
  const { host, comfy } = useComfyApiStore()
  return {
    version: host,
    runtime: createNodeApiRuntime(
      host.identifyPack,
      getSharedExtensionRuntime(),
      comfy.isInteracting
    )
  }
}

/** The host's one door into the node API; the runtime joins when a pack first imports a served module. */
export const useNodeApiHost = defineStore('nodeApiHost', () =>
  createNodeApiHost(joinRuntime)
)

export function createNodeApiHost(join: () => Promise<JoinedRuntime>) {
  let joined: VersionHost | undefined
  let canvas: CanvasSource | undefined
  let packs: { readonly served: readonly ServedPack[] | undefined } | undefined
  let published = false
  let ready = false

  const joinOnce = once(async () => {
    const { version, runtime } = await join()
    if (canvas) version.provideCanvas(canvas)
    if (packs) version.providePacks(packs.served)
    if (published) version.publish()
    if (ready) version.markReady()
    joined = version
    return runtime
  })

  const loads = new Map<VersionName, Promise<Comfy>>()

  async function loadVersion(name: VersionName): Promise<Comfy> {
    const [runtime, { createApi }] = await Promise.all([
      joinOnce(),
      VERSION_LIST[name]()
    ])
    return createApi(runtime)
  }

  function load(name: VersionName): Promise<Comfy>
  function load(name: typeof V4_MIGRATION): Promise<V4Migration>
  function load(name: string): Promise<Comfy | V4Migration>
  function load(name: string): Promise<Comfy | V4Migration> {
    if (name === V4_MIGRATION) {
      return joinOnce().then((runtime) => runtime.v4Migration)
    }
    if (!isVersionName(name)) {
      return Promise.reject(
        new TypeError(`[comfy] No node API version is named '${name}'.`)
      )
    }
    let loading = loads.get(name)
    if (!loading) {
      loading = loadVersion(name)
      loads.set(name, loading)
    }
    return loading
  }

  const calls = {
    provideCanvas(source: CanvasSource) {
      canvas = source
      joined?.provideCanvas(source)
    },
    publish() {
      published = true
      ready = false
      Object.defineProperty(globalThis, NODE_API_LOADER, {
        value: load,
        configurable: true
      })
      joined?.publish()
    },
    markReady() {
      ready = true
      joined?.markReady()
    },
    providePacks(served: readonly ServedPack[] | undefined) {
      packs = { served }
      joined?.providePacks(served)
    },
    endDocument(graph) {
      joined?.endDocument(graph)
    },
    loadEnded() {
      joined?.loadEnded()
    },
    beginDocument() {
      joined?.beginDocument()
    },
    startHistoryRestore(graph) {
      holdDocument(graph)
      joined?.startHistoryRestore(graph)
    },
    beforeHistoryRestore(graph, state) {
      beginRestore(graph, state)
      joined?.beforeHistoryRestore(graph, state)
    },
    afterHistoryRestore(graph) {
      endRestore(graph)
      joined?.afterHistoryRestore(graph)
    },
    deliverPreview(rootGraph, executionId, blob) {
      joined?.deliverPreview(rootGraph, executionId, blob)
    },
    async importWorkflowFile(
      file: File
    ): Promise<ImportedWorkflow | undefined> {
      return (
        (await joined?.importWorkflowFile(file)) ?? tryExtImportWorkflow(file)
      )
    }
  } satisfies Omit<VersionHost, 'queue' | 'frontendExecution'>

  const frontendExecution: PromptBuildHooks = {
    adoptNodes: (nodes) => joined?.frontendExecution.adoptNodes(nodes),
    omittedInputs: (node) =>
      joined?.frontendExecution.omittedInputs(node) ?? [],
    ...extPromptStages
  }

  return {
    ...calls,
    load,
    frontendExecution,
    queue: {
      promptsAccepted(
        graphId: string,
        requestId: number,
        prompts: readonly AcceptedPrompt[]
      ) {
        for (const { promptId, nodeCount } of prompts)
          joined?.queue.promptSubmitted(requestId, promptId, nodeCount)
        notifyExtQueueAfterRun(
          graphId,
          prompts.map(({ promptId }) => promptId)
        )
      },
      promptRejected(graphId: string) {
        joined?.queue.promptRejected()
        notifyExtQueueRejected(graphId)
      },
      queueSettled: () => joined?.queue.queueSettled()
    }
  }
}
