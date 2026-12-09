import type { abortPrompt } from './promptPipeline'
import type { t } from './schema'
import type {
  defineCommand,
  defineComponent,
  defineNodeSpec,
  defineSetting,
  defineStorage
} from './tokens'
import type { ApiVersion, ComfyExtensionContext, STABLE } from './types'

/** What `/comfy/api/v4.js` exports as `comfy`: one frozen object for the life of the module. */
export interface Comfy {
  /** Whether this API is stable; `false` until the flagship packs port and pass QA. */
  readonly STABLE: typeof STABLE
  /** The frozen version of this API, `[4, 0, 0]` at 4.0.0. */
  getApiVersion(): ApiVersion
  /** Whether this API is at least `version`, written `'v4.0.1'` or `'4.0.1'`; any other text gives `undefined`, reported once. */
  isApiVersionAtLeast(version: string): boolean | undefined
  /** Whether this API ships the additive feature `name`; an unknown name gives `false`. */
  hasFeature(name: string): boolean
  /** The context of the pack whose module `meta` is, one per served pack folder; it never throws, and a refused module gets a context whose signal is already aborted. */
  registerPack(meta: { readonly url: string }): ComfyExtensionContext
  readonly t: typeof t
  readonly defineSetting: typeof defineSetting
  readonly defineCommand: typeof defineCommand
  readonly defineStorage: typeof defineStorage
  readonly defineNodeSpec: typeof defineNodeSpec
  readonly defineComponent: typeof defineComponent
  readonly abortPrompt: typeof abortPrompt
  readonly documents: ComfyDocuments
  readonly nodes: ComfyNodes
  readonly widgets: ComfyWidgets
  readonly slots: ComfySlots
  readonly links: ComfyLinks
  readonly groups: ComfyGroups
}

/** Calls about one document, named by its `DocumentUid`; none in this preview. */
export interface ComfyDocuments {}
/** Calls about one node, named by its `NodeId`, from any module; none in this preview. */
export interface ComfyNodes {}
/** Calls about one widget, named by its `WidgetId`, from any module; none in this preview. */
export interface ComfyWidgets {}
/** Calls about one slot, named by its `SlotId`, from any module; none in this preview. */
export interface ComfySlots {}
/** Calls that make or break a link, from any module; none in this preview. */
export interface ComfyLinks {}
/** Calls about one group, named by its `GroupId`, from any module; none in this preview. */
export interface ComfyGroups {}
