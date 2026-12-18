import { reportError } from '@comfyorg/telemetry/reportError'

import { nodeReads } from '@/platform/nodeApi/shared/reads'
import {
  inOneStep,
  runningAs,
  runningPack
} from '@/platform/nodeApi/shared/runningAs'

import { createComponentsRegistry } from './components'
import type { ComponentsRegistry } from './components'
import { createDocumentsService } from './documents'
import type { ExtApiHost } from './host'
import { createPresentationRegistry } from './presentation'
import type { PresentationRegistry } from './presentation'
import { createPromptPipelineRegistry } from './promptPipeline'
import type { PromptPipelineRegistry } from './promptPipeline'
import { createExtensionRegistries } from './registries'
import type { ExtensionRegistries } from './registries'
import {
  createBackendService,
  createCommandsService,
  createDefinitionsService,
  createModelsService,
  createNodeOverlayService,
  createQueueService,
  createSettingsService,
  createStorageService,
  createUiService
} from './services'
import { STABLE } from './types'
import type {
  AuditedEditRequest,
  ComfyExtensionContext,
  ComfyNodeReads,
  DocumentReader,
  DocumentUid,
  EditBuilder,
  EphemeralPresentWriter,
  NodeOverlayService,
  PackId,
  PackRefusedReason,
  PromptTransformContext
} from './types'

import { createV4Migration } from './v4Migration'
import type { V4Migration } from './v4Migration'

interface LivePack {
  readonly controller: AbortController
  readonly ctx: ComfyExtensionContext
}

export interface ExtensionRuntime {
  readonly stable: typeof STABLE
  readonly components: ComponentsRegistry
  readonly registries: ExtensionRegistries
  readonly presentation: PresentationRegistry
  readonly promptPipeline: PromptPipelineRegistry
  readonly v4Migration: V4Migration
  /** `comfy.nodes`, which the host reads through the runtime so a session with no pack never loads it. */
  readonly nodes: ComfyNodeReads
  getActiveDocumentReader(): DocumentReader | undefined
  /** The reader of the open document `uid` that the id functions edit through: the running pack's, else the host's. */
  getDocumentReader(uid: DocumentUid): DocumentReader | undefined
  getEphemeralWriter(
    packId: PackId,
    docUid: DocumentUid
  ): EphemeralPresentWriter | undefined
  createPromptTransformContext(
    packId: PackId,
    docUid: DocumentUid,
    signal: AbortSignal
  ): PromptTransformContext
  /** The one context of the pack `packId` until it is deactivated; the first call makes it. */
  packContext(packId: string, version?: string): ComfyExtensionContext
  /** A context whose signal is already aborted with `message`, so every registration on it is a no-op. */
  refusedContext(message: string): ComfyExtensionContext
  deactivatePack(packId: string): boolean
  activePacks(): readonly PackId[]
  dispose(): void
}

/** Creates an isolated, loader-bound extension runtime over an `ExtApiHost`. */
export function createExtensionRuntime(host: ExtApiHost): ExtensionRuntime {
  const reportFailure = (
    packId: PackId,
    area: string,
    error: unknown
  ): void => {
    host.reportFailure(packId, area, error)
  }

  const components = createComponentsRegistry(reportFailure)
  const registries = createExtensionRegistries(reportFailure)
  const presentation = createPresentationRegistry(reportFailure)
  const promptPipeline = createPromptPipelineRegistry(
    reportFailure,
    host.reportDeprecation
  )
  const livePacks = new Map<PackId, LivePack>()
  const hostReaderController = new AbortController()
  const hostDocuments = createDocumentsService(
    host,
    components,
    registries,
    'host' as PackId,
    hostReaderController.signal
  )

  function handleAuditedEdit(
    req: AuditedEditRequest,
    build: (tx: EditBuilder) => void
  ): void {
    reportError(new Error(`${req.packId} requested an edit: ${req.reason}`), {
      errorType: 'ext_api_requested_edit',
      surface: 'platform',
      level: 'warning',
      sentryMode: 'never',
      tags: { pack_id: req.packId, reason: req.reason }
    })
    queueMicrotask(() => {
      const doc = hostDocuments.get(req.docUid)
      if (!doc) return
      runningAs({ kind: 'requested', packId: req.packId }, () =>
        inOneStep(() => doc.edit(build))
      )
    })
  }

  function makeEphemeralWriter(
    packId: PackId,
    docUid: DocumentUid,
    packOverlays: NodeOverlayService
  ): EphemeralPresentWriter {
    return presentation.createEphemeralWriter(packId, docUid, {
      setStatus: (nodeId, status) =>
        packOverlays.setStatus(docUid, nodeId, status),
      setProgress: (nodeId, fraction) =>
        packOverlays.setProgress(docUid, nodeId, fraction),
      setEphemeralComponent: (nodeId, token, value) => {
        const backend = host.documents.get(docUid)
        if (!backend) return false
        const validation = components.validateWrite(token.key, value)
        if (!validation.ok || validation.persist) return false
        return components.writeComponent(
          backend,
          token.key,
          nodeId,
          validation.parsed,
          false,
          validation.target
        )
      },
      onAuditedEdit: handleAuditedEdit
    })
  }

  function getEphemeralWriter(
    packId: PackId,
    docUid: DocumentUid
  ): EphemeralPresentWriter | undefined {
    const live = livePacks.get(packId)
    if (!live || !host.documents.get(docUid)) return undefined
    return makeEphemeralWriter(packId, docUid, live.ctx.nodes)
  }

  function deactivatePack(packId: string): boolean {
    const branded = packId as PackId
    const live = livePacks.get(branded)
    if (!live) return false
    livePacks.delete(branded)
    live.controller.abort()
    return true
  }

  function createContext(
    pack: ComfyExtensionContext['pack'],
    signal: AbortSignal
  ): ComfyExtensionContext {
    const packId = pack.id
    const overlays = createNodeOverlayService(host, packId, signal)
    return {
      pack,
      signal,
      documents: createDocumentsService(
        host,
        components,
        registries,
        packId,
        signal
      ),
      defs: createDefinitionsService(host, registries, packId, signal),
      components: components.createPackService(packId, signal),
      present: presentation.createPresentService(packId, signal, (docUid) =>
        getEphemeralWriter(packId, docUid)
      ),
      widgets: registries.createWidgetsService(packId, signal),
      editors: registries.createEditorsService(packId, signal),
      assets: registries.createAssetsService(packId, signal, host.assets),
      menus: registries.createMenusService(packId, signal),
      rules: registries.createRulesService(packId, signal),
      nodes: overlays,
      queue: createQueueService(
        host,
        presentation,
        promptPipeline,
        components,
        overlays,
        handleAuditedEdit,
        packId,
        signal
      ),
      ui: createUiService(host, packId, signal),
      commands: createCommandsService(host, packId, signal),
      settings: createSettingsService(host, packId, signal),
      storage: createStorageService(host, packId, signal),
      backend: createBackendService(host, packId, signal),
      models: createModelsService(host)
    }
  }

  function packContext(
    packId: string,
    version?: string
  ): ComfyExtensionContext {
    const branded = packId as PackId
    const live = livePacks.get(branded)
    if (live) return live.ctx
    const controller = new AbortController()
    const ctx = createContext({ id: branded, version }, controller.signal)
    livePacks.set(branded, { controller, ctx })
    return ctx
  }

  function refusedContext(message: string): ComfyExtensionContext {
    const reason: PackRefusedReason = { reason: 'pack_refused', message }
    return createContext(
      { id: '' as PackId, version: undefined },
      AbortSignal.abort(reason)
    )
  }

  function dispose(): void {
    hostReaderController.abort()
    for (const packId of livePacks.keys()) {
      deactivatePack(packId)
    }
  }

  function createPromptTransformContext(
    packId: PackId,
    docUid: DocumentUid,
    signal: AbortSignal
  ): PromptTransformContext {
    const packOverlays =
      livePacks.get(packId)?.ctx.nodes ??
      createNodeOverlayService(host, packId, AbortSignal.abort())
    const present = makeEphemeralWriter(packId, docUid, packOverlays)
    return {
      assets: host.assets ?? {
        upload: async () => undefined
      },
      present,
      signal
    }
  }

  return {
    stable: STABLE,
    components,
    registries,
    presentation,
    promptPipeline,
    v4Migration: createV4Migration(
      livePacks,
      promptPipeline.registerLegacyVirtualResolver,
      reportFailure
    ),
    nodes: nodeReads,
    getActiveDocumentReader: () => hostDocuments.active(),
    getDocumentReader(uid) {
      const running = livePacks.get(runningPack() as PackId)
      return (running?.ctx.documents ?? hostDocuments).get(uid)
    },
    getEphemeralWriter,
    createPromptTransformContext,
    packContext,
    refusedContext,
    deactivatePack,
    activePacks: () => [...livePacks.keys()],
    dispose
  }
}
