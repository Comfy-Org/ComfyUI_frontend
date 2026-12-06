import * as hostAdapterModule from './hostAdapter'
import type {
  EcsHostInputSlotLike,
  EcsHostLinksCollection,
  EcsHostOutputSlotLike,
  EcsHostWidgetLike
} from './hostAdapter'
import * as promptPipelineModule from './promptPipeline'
import type {
  AppliedPromptTransformRecord,
  EcsPromptTransformRuntimeContext
} from './promptPipeline'
import * as registriesModule from './registries'
import * as registryAccessModule from './registryAccess'
import * as runtimeModule from './runtime'
import type { EcsWorldNodeSnapshot } from './runtime'
import * as schemaModule from './schema'
import type {
  ObjectShapeOutput,
  StandardSchemaIssue,
  StandardSchemaResult,
  StandardSchemaV1Props
} from './schema'
import * as tokensModule from './tokens'
import { ECS_API_STABLE, ECS_API_VERSION } from './types'
import type {
  AssetMetadata,
  AssetMetadataProviderContribution,
  AssetRef,
  BackendMessageFilter,
  BackendMessageObserverEntry,
  BackendMessagePayload,
  BadgeTone,
  ConnectionValidationResult,
  DefsResource,
  EcsExtensionDefinition,
  EditSystem,
  ExecSystem,
  JsonPrimitive,
  LoadSystem,
  NodeDefSummary,
  NodeProgressInput,
  NodeProgressValue,
  ObserverEventKind,
  PresentSystem,
  SidebarTabContext,
  SystemDescriptor,
  SystemFn,
  Unsubscribe,
  UploadedAssetInfo,
  WidgetInteractionSpec,
  WidgetSizingSpec
} from './types'
import * as worldModule from './world'

/** Structured public `@comfyorg/ext-ecs` author API surface. */
export const extApiEcs = {
  version: ECS_API_VERSION,
  stable: ECS_API_STABLE,
  schema: schemaModule,
  tokens: {
    ...tokensModule,
    defineResource: tokensModule.defineResource,
    defineStorage: tokensModule.defineStorage
  },
  promptPipeline: {
    ...promptPipelineModule,
    PROMPT_TRANSFORM_STAGES: promptPipelineModule.PROMPT_TRANSFORM_STAGES,
    isPromptAbortSignal: promptPipelineModule.isPromptAbortSignal
  },
  world: worldModule,
  registries: registriesModule,
  hostAdapter: hostAdapterModule,
  runtime: {
    ...runtimeModule,
    EcsExtensionRuntime: runtimeModule.EcsExtensionRuntime,
    installEcsDevGlobal: runtimeModule.installEcsDevGlobal
  },
  registryAccess: {
    ...registryAccessModule,
    normalizeEcsWidgetValue: registryAccessModule.normalizeEcsWidgetValue,
    getEcsTypeColor: registryAccessModule.getEcsTypeColor,
    getEcsWidgetRenderer: registryAccessModule.getEcsWidgetRenderer,
    getEcsAttachedWidgetsForNode:
      registryAccessModule.getEcsAttachedWidgetsForNode,
    queryEcsCompletions: registryAccessModule.queryEcsCompletions,
    queryEcsAssetMetadata: registryAccessModule.queryEcsAssetMetadata,
    validateEcsConnection: registryAccessModule.validateEcsConnection,
    canEcsDropOnNode: registryAccessModule.canEcsDropOnNode,
    dispatchEcsNodeDrop: registryAccessModule.dispatchEcsNodeDrop,
    tryEcsImportWorkflow: registryAccessModule.tryEcsImportWorkflow,
    dispatchEcsNodeDoubleClick: registryAccessModule.dispatchEcsNodeDoubleClick,
    runEcsPromptTransforms: registryAccessModule.runEcsPromptTransforms,
    notifyEcsGraphChanged: registryAccessModule.notifyEcsGraphChanged,
    notifyEcsBackendMessage: registryAccessModule.notifyEcsBackendMessage,
    getEcsNodeProgress: registryAccessModule.getEcsNodeProgress,
    createEcsSidebarTabContext: registryAccessModule.createEcsSidebarTabContext,
    createEcsWidgetBinding: registryAccessModule.createEcsWidgetBinding,
    createEcsAttachedWidgetBinding:
      registryAccessModule.createEcsAttachedWidgetBinding
  }
} as const

/** Public type contract surface exposed by `@comfyorg/ext-ecs`. */
export interface ExtApiEcsPublicTypes {
  readonly promptTransformRuntimeContext: EcsPromptTransformRuntimeContext
  readonly appliedPromptTransformRecord: AppliedPromptTransformRecord
  readonly hostWidgetLike: EcsHostWidgetLike
  readonly hostInputSlotLike: EcsHostInputSlotLike
  readonly hostOutputSlotLike: EcsHostOutputSlotLike
  readonly hostLinksCollection: EcsHostLinksCollection
  readonly worldNodeSnapshot: EcsWorldNodeSnapshot
  readonly objectShapeOutput: ObjectShapeOutput<Record<string, never>>
  readonly standardSchemaIssue: StandardSchemaIssue
  readonly standardSchemaResult: StandardSchemaResult<unknown>
  readonly standardSchemaV1Props: StandardSchemaV1Props<unknown>
  readonly jsonPrimitive: JsonPrimitive
  readonly badgeTone: BadgeTone
  readonly uploadedAssetInfo: UploadedAssetInfo
  readonly systemFn: SystemFn<never>
  readonly systemDescriptor: SystemDescriptor<never>
  readonly loadSystem: LoadSystem
  readonly editSystem: EditSystem
  readonly presentSystem: PresentSystem
  readonly execSystem: ExecSystem
  readonly connectionValidationResult: ConnectionValidationResult
  readonly widgetSizingSpec: WidgetSizingSpec
  readonly widgetInteractionSpec: WidgetInteractionSpec
  readonly observerEventKind: ObserverEventKind
  readonly backendMessagePayload: BackendMessagePayload
  readonly backendMessageFilter: BackendMessageFilter
  readonly backendMessageObserverEntry: BackendMessageObserverEntry
  readonly assetRef: AssetRef
  readonly assetMetadata: AssetMetadata
  readonly assetMetadataProviderContribution: AssetMetadataProviderContribution
  readonly sidebarTabContext: SidebarTabContext
  readonly nodeProgressValue: NodeProgressValue
  readonly nodeProgressInput: NodeProgressInput
  readonly nodeDefSummary: NodeDefSummary
  readonly defsResource: DefsResource
}

/** Registers an ECS extension definition with the active ComfyUI ECS runtime singleton. */
export function registerEcsExtension(
  definition: EcsExtensionDefinition
): Unsubscribe {
  return runtimeModule.getEcsExtensionRuntime().registerExtension(definition)
}

/** Unregisters an ECS extension pack from the active ComfyUI ECS runtime singleton. */
export function unregisterEcsExtension(packId: string): boolean {
  return runtimeModule.getEcsExtensionRuntime().unregisterExtension(packId)
}
