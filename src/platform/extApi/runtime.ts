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
import { API_VERSION, STABLE } from './types'
import type {
  AuditedEditRequest,
  ComfyExtensionContext,
  DocumentReader,
  DocumentUid,
  EditBuilder,
  EphemeralPresentWriter,
  ExtensionActivate,
  NodeOverlayService,
  PackId,
  PromptTransformContext
} from './types'

export type PackActivationResult =
  | { readonly ok: true; readonly packId: PackId; readonly dispose: () => void }
  | { readonly ok: false; readonly packId: PackId; readonly cause: unknown }

export interface ExtensionRuntime {
  readonly stable: typeof STABLE
  readonly apiVersion: typeof API_VERSION
  readonly components: ComponentsRegistry
  readonly registries: ExtensionRegistries
  readonly presentation: PresentationRegistry
  readonly promptPipeline: PromptPipelineRegistry
  readonly auditedEdits: readonly AuditedEditRequest[]
  getActiveDocumentReader(): DocumentReader | undefined
  getEphemeralWriter(
    packId: PackId,
    docUid: DocumentUid
  ): EphemeralPresentWriter | undefined
  createPromptTransformContext(
    packId: PackId,
    docUid: DocumentUid,
    signal: AbortSignal
  ): PromptTransformContext
  activatePack(
    packId: string,
    activate: ExtensionActivate,
    options?: { readonly version?: string; readonly signal?: AbortSignal }
  ): Promise<PackActivationResult>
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
  const auditedEdits: AuditedEditRequest[] = []
  const activeControllers = new Map<PackId, AbortController>()
  const packOverlaysMap = new Map<PackId, NodeOverlayService>()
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
    auditedEdits.push(req)
    const doc = hostDocuments.get(req.docUid)
    if (!doc) return
    queueMicrotask(() => {
      doc.edit(build)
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
    const controller = activeControllers.get(packId)
    const packOverlays = packOverlaysMap.get(packId)
    if (!controller || controller.signal.aborted || !packOverlays) {
      return undefined
    }
    if (!host.documents.get(docUid)) return undefined
    return makeEphemeralWriter(packId, docUid, packOverlays)
  }

  function deactivatePack(packId: string): boolean {
    const branded = packId as PackId
    const controller = activeControllers.get(branded)
    if (!controller) return false
    activeControllers.delete(branded)
    packOverlaysMap.delete(branded)
    controller.abort()
    return true
  }

  async function activatePack(
    packId: string,
    activate: ExtensionActivate,
    options?: { readonly version?: string; readonly signal?: AbortSignal }
  ): Promise<PackActivationResult> {
    const branded = packId as PackId
    deactivatePack(branded)

    const controller = new AbortController()
    activeControllers.set(branded, controller)

    if (options?.signal) {
      if (options.signal.aborted) {
        deactivatePack(branded)
        return {
          ok: true,
          packId: branded,
          dispose: () => deactivatePack(branded)
        }
      }
      options.signal.addEventListener('abort', () => deactivatePack(branded), {
        once: true
      })
    }

    const { signal } = controller
    const overlays = createNodeOverlayService(host, branded, signal)
    packOverlaysMap.set(branded, overlays)
    const ctx: ComfyExtensionContext = {
      apiVersion: API_VERSION,
      pack: { id: branded, version: options?.version },
      signal,
      documents: createDocumentsService(
        host,
        components,
        registries,
        branded,
        signal
      ),
      defs: createDefinitionsService(host, registries, branded, signal),
      components: components.createPackService(branded, signal),
      present: presentation.createPresentService(branded, signal, (docUid) =>
        getEphemeralWriter(branded, docUid)
      ),
      widgets: registries.createWidgetsService(branded, signal),
      editors: registries.createEditorsService(branded, signal),
      assets: registries.createAssetsService(branded, signal, host.assets),
      menus: registries.createMenusService(branded, signal),
      rules: registries.createRulesService(branded, signal),
      nodes: overlays,
      queue: createQueueService(
        host,
        presentation,
        promptPipeline,
        components,
        overlays,
        handleAuditedEdit,
        branded,
        signal
      ),
      ui: createUiService(host, branded, signal),
      commands: createCommandsService(host, branded, signal),
      settings: createSettingsService(host, branded, signal),
      storage: createStorageService(host, branded),
      backend: createBackendService(host, branded, signal),
      models: createModelsService(host)
    }

    try {
      await activate(ctx)
      return {
        ok: true,
        packId: branded,
        dispose: () => deactivatePack(branded)
      }
    } catch (cause) {
      deactivatePack(branded)
      host.reportFailure(branded, 'runtime.activate', cause)
      return { ok: false, packId: branded, cause }
    }
  }

  function dispose(): void {
    hostReaderController.abort()
    for (const packId of activeControllers.keys()) {
      deactivatePack(packId)
    }
  }

  function createPromptTransformContext(
    packId: PackId,
    docUid: DocumentUid,
    signal: AbortSignal
  ): PromptTransformContext {
    const packOverlays =
      packOverlaysMap.get(packId) ??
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
    apiVersion: API_VERSION,
    components,
    registries,
    presentation,
    promptPipeline,
    auditedEdits,
    getActiveDocumentReader: () => hostDocuments.active(),
    getEphemeralWriter,
    createPromptTransformContext,
    activatePack,
    deactivatePack,
    activePacks: () => [...activeControllers.keys()],
    dispose
  }
}
