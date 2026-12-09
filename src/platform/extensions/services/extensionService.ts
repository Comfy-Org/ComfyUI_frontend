import { once } from 'es-toolkit'
import type { WatchHandle } from 'vue'

import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useErrorHandling } from '@/composables/useErrorHandling'
import { legacyMenuCompat } from '@/lib/litegraph/src/contextMenuCompat'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import { KeybindingImpl } from '@comfyorg/keybindings/keybinding'
import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'
import { useMenuItemStore } from '@/stores/menuItemStore'
import { useWidgetStore } from '@/stores/widgetStore'
import { useBottomPanelStore } from '@/stores/workspace/bottomPanelStore'
import { useSidebarTabStore } from '@/stores/workspace/sidebarTabStore'
import type {
  ComfyApp,
  ComfyExtension,
  GraphConfigureContext
} from '@/types/comfy'
import type { AuthUserInfo } from '@comfyorg/api-client/authTypes'
import type { LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useApp } from '@/scripts/appInstance'
import { provideExtensionService } from '@/platform/extensions/services/extensionServiceAccess'
import { captureLegacyGraphPatches } from '@/services/legacyGraphPatchCompat'

const graphLoadLifecycleHooks = new Set<string>([
  'beforeLoadGraph',
  'beforeConfigureGraph',
  'afterConfigureGraph',
  'afterLoadGraph',
  'onGraphLoadError'
] satisfies (keyof ComfyExtension)[])

const graphLoadEntrypoints = [
  'loadGraphData',
  'loadApiJson'
] satisfies (keyof ComfyApp)[]

const graphConfigureHooks = new Set<string>([
  'beforeConfigureGraph',
  'afterConfigureGraph'
])

function argsWithApp(
  method: string,
  args: readonly unknown[],
  app: ComfyApp
): unknown[] {
  return graphConfigureHooks.has(method)
    ? [...args.slice(0, -1), app, ...args.slice(-1)]
    : [...args, app]
}

const graphLoadHookOrigin = Symbol('graphLoadHookOrigin')

/** True when this `handleFile` call came through a graph-load hook's app. */
export function isGraphLoadHookOrigin(options: unknown): boolean {
  return (
    typeof options === 'object' &&
    options !== null &&
    (options as Record<symbol, unknown>)[graphLoadHookOrigin] === true
  )
}

function withGraphLoadHookOrigin(options: unknown): object {
  return typeof options === 'object' && options !== null
    ? { ...options, [graphLoadHookOrigin]: true }
    : { [graphLoadHookOrigin]: true }
}

function createGraphLoadHookDispatch(app: ComfyApp) {
  let dispatching = true
  const overrides = new Map<PropertyKey, unknown>()
  for (const name of graphLoadEntrypoints) {
    const original = app[name]
    overrides.set(name, (...args: unknown[]) =>
      dispatching ? Promise.resolve(false) : Reflect.apply(original, app, args)
    )
  }
  {
    const original = app.handleFile
    overrides.set('handleFile', (...args: unknown[]) => {
      if (!dispatching) return Reflect.apply(original, app, args)
      const [file, openSource, options] = args
      return Reflect.apply(original, app, [
        file,
        openSource,
        withGraphLoadHookOrigin(options)
      ])
    })
  }
  const hookApp = new Proxy(app, {
    get(target, property) {
      const override = overrides.get(property)
      if (override !== undefined) return override
      const value: unknown = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
  return {
    hookApp,
    endDispatch: () => {
      dispatching = false
    }
  }
}

function createSetupHookApp(app: ComfyApp, extensionName: string): ComfyApp {
  const manager = Object(app.extensionManager) as ComfyApp['extensionManager']
  const extensionManager = new Proxy(manager, {
    get(target, property) {
      if (property === 'registerSidebarTab') {
        return (tab: Parameters<typeof target.registerSidebarTab>[0]) => {
          const attributedManager = target as typeof target & {
            registerSidebarTabForExtension?: (
              tab: Parameters<typeof target.registerSidebarTab>[0],
              extensionName: string
            ) => void
          }
          return attributedManager.registerSidebarTabForExtension
            ? attributedManager.registerSidebarTabForExtension(
                tab,
                extensionName
              )
            : target.registerSidebarTab(tab)
        }
      }
      const value: unknown = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
  return new Proxy(app, {
    get(target, property) {
      if (property === 'extensionManager') return extensionManager
      const value: unknown = Reflect.get(target, property, target)
      return typeof value === 'function' ? value.bind(target) : value
    }
  })
}

type StartupHook =
  | 'init'
  | 'addCustomNodeDefs'
  | 'registerCustomNodes'
  | 'setup'

export interface StartupHookFailure {
  extension: ComfyExtension
  method: StartupHook
  error: unknown
}

export const useExtensionService = () => {
  const extensionStore = useExtensionStore()
  const settingStore = useSettingStore()
  const keybindingStore = useKeybindingStore()
  const sidebarTabStore = useSidebarTabStore()
  const {
    wrapWithErrorHandling,
    wrapWithErrorHandlingAsync,
    toastErrorHandler
  } = useErrorHandling()

  /**
   * Register an extension with the app.
   * @returns A disposer that stops the extension's auth hooks and unregisters it.
   */
  const registerExtension = (extension: ComfyExtension) => {
    if (extensionStore.isHoldingCustomNodes) {
      extensionStore.holdCustomNode(extension)
      return once(() => extensionStore.releaseHeldCustomNode(extension))
    }
    return registerExtensionNow(extension)
  }

  /** Registers an extension even while new ones are held. */
  const registerExtensionNow = (extension: ComfyExtension) => {
    extensionStore.registerExtension(extension)

    const contributes = extensionStore.contributes(extension.name)
    const addKeybinding = wrapWithErrorHandling(
      keybindingStore.addDefaultKeybinding
    )
    const addSetting = wrapWithErrorHandling(settingStore.addExtensionSetting)

    if (contributes) {
      extension.keybindings?.forEach((keybinding) => {
        addKeybinding(new KeybindingImpl(keybinding))
      })
      useCommandStore().loadExtensionCommands(extension)
      useMenuItemStore().loadExtensionMenuCommands(extension)
    }
    extension.settings?.forEach(addSetting)
    if (contributes) {
      useBottomPanelStore().registerExtensionBottomPanelTabs(extension)
    }
    if (extension.getCustomWidgets) {
      void (async () => {
        if (extension.getCustomWidgets) {
          const widgets = await extension.getCustomWidgets(useApp())
          useWidgetStore().registerCustomWidgets(widgets)
        }
      })()
    }

    if (!contributes) {
      return once(() => extensionStore.unregisterExtension(extension.name))
    }

    const authHookHandles: WatchHandle[] = []

    if (extension.onAuthUserResolved) {
      const { onUserResolved } = useCurrentUser()
      const handleUserResolved = wrapWithErrorHandlingAsync(
        (user: AuthUserInfo) => extension.onAuthUserResolved?.(user, useApp()),
        (error) => {
          console.error('[Extension Auth Hook Error]', {
            extension: extension.name,
            hook: 'onAuthUserResolved',
            error
          })
          toastErrorHandler(error)
        }
      )
      authHookHandles.push(
        onUserResolved((user) => {
          void handleUserResolved(user)
        })
      )
    }

    if (extension.onAuthTokenRefreshed) {
      const { onTokenRefreshed } = useCurrentUser()
      const handleTokenRefreshed = wrapWithErrorHandlingAsync(
        () => extension.onAuthTokenRefreshed?.(),
        (error) => {
          console.error('[Extension Auth Hook Error]', {
            extension: extension.name,
            hook: 'onAuthTokenRefreshed',
            error
          })
          toastErrorHandler(error)
        }
      )
      authHookHandles.push(
        onTokenRefreshed(() => {
          void handleTokenRefreshed()
        })
      )
    }

    if (extension.onAuthUserLogout) {
      const { onUserLogout } = useCurrentUser()
      const handleUserLogout = wrapWithErrorHandlingAsync(
        () => extension.onAuthUserLogout?.(),
        (error) => {
          console.error('[Extension Auth Hook Error]', {
            extension: extension.name,
            hook: 'onAuthUserLogout',
            error
          })
          toastErrorHandler(error)
        }
      )
      authHookHandles.push(
        onUserLogout(() => {
          void handleUserLogout()
        })
      )
    }

    return once(() => {
      authHookHandles.forEach((stop) => stop())
      extensionStore.unregisterExtension(extension.name)
    })
  }

  type RemoveLastAppParam<T> = T extends (
    ...args: [...infer Rest, ComfyApp]
  ) => infer R
    ? (...args: Rest) => R
    : T extends (
          ...args: [...infer Rest, ComfyApp, GraphConfigureContext]
        ) => infer R
      ? (...args: [...Rest, GraphConfigureContext]) => R
      : T

  type KnownExtensionMethods = Exclude<keyof ComfyExtension, number | symbol>

  type ComfyExtensionMethod<T extends KnownExtensionMethods> =
    ComfyExtension[T] extends (...args: unknown[]) => unknown
      ? ComfyExtension[T]
      : (...args: unknown[]) => unknown

  type ComfyExtensionParamsWithoutApp<T extends KnownExtensionMethods> =
    RemoveLastAppParam<ComfyExtensionMethod<T>>
  /**
   * Invoke an extension callback
   * @param {keyof ComfyExtension} method The extension callback to execute
   * @param  {unknown[]} args Any arguments to pass to the callback
   * @returns
   */
  const invokeExtensions = <T extends KnownExtensionMethods>(
    method: T,
    ...args: Parameters<ComfyExtensionParamsWithoutApp<T>>
  ) => {
    const results: ReturnType<ComfyExtensionMethod<T>>[] = []
    for (const ext of extensionStore.enabledExtensions) {
      if (method in ext) {
        try {
          const fn = ext[method]
          if (typeof fn === 'function') {
            results.push(fn.call(ext, ...argsWithApp(method, args, useApp())))
          }
        } catch (error) {
          console.error(
            `Error calling extension '${ext.name}' method '${method}'`,
            { error },
            { extension: ext },
            { args }
          )
        }
      }
    }
    return results
  }

  const invokeExtensionsAsync = async <T extends KnownExtensionMethods>(
    method: T,
    ...args: Parameters<ComfyExtensionParamsWithoutApp<T>>
  ) => {
    const graphLoadDispatch = graphLoadLifecycleHooks.has(method)
      ? createGraphLoadHookDispatch(useApp())
      : undefined
    const app = graphLoadDispatch?.hookApp ?? useApp()
    const logError = (ext: ComfyExtension, error: unknown) =>
      logHookError(ext, method, args, error)

    const results: unknown[] = []
    const calls: {
      ext: ComfyExtension
      index: number
      result: Promise<unknown>
    }[] = []
    for (const ext of extensionStore.enabledExtensions) {
      try {
        const fn = ext[method]
        if (typeof fn !== 'function') continue

        if (method === 'setup') {
          calls.push({
            ext,
            index: results.push(undefined) - 1,
            result: (async () => {
              legacyMenuCompat.setCurrentExtension(ext.name)
              try {
                return await sidebarTabStore.attributeRegistrationsTo(
                  ext.name,
                  () =>
                    captureLegacyGraphPatches(useApp(), ext, method, () =>
                      fn.call(ext, ...args, createSetupHookApp(app, ext.name))
                    )
                )
              } finally {
                legacyMenuCompat.setCurrentExtension(null)
              }
            })().catch((error) => logError(ext, error))
          })
          continue
        }

        const result: unknown = captureLegacyGraphPatches(
          useApp(),
          ext,
          method,
          () => fn.call(ext, ...argsWithApp(method, args, app))
        )
        const index = results.push(result) - 1
        if (result !== undefined)
          calls.push({ ext, index, result: Promise.resolve(result) })
      } catch (error) {
        logError(ext, error)
      }
    }
    try {
      const values = await Promise.all(calls.map(({ result }) => result)).catch(
        () =>
          Promise.all(
            calls.map(({ ext, result }) =>
              result.catch((error) => {
                logError(ext, error)
                return undefined
              })
            )
          )
      )
      calls.forEach(({ index }, position) => {
        results[index] = values[position]
      })
      return results
    } finally {
      graphLoadDispatch?.endDispatch()
    }
  }

  /** Runs every `nodeCreated` hook for a node now, deferring rejection handling inside `withDeferredNodeCreatedSettlement`. */
  const invokeNodeCreated = (node: LGraphNode) => {
    const pending = deferredNodeCreatedResults
    if (!pending) {
      void invokeExtensionsAsync('nodeCreated', node)
      return
    }
    const app = useApp()
    for (const ext of extensionStore.enabledExtensions) {
      const fn = ext.nodeCreated
      if (typeof fn !== 'function') continue
      try {
        const result: unknown = captureLegacyGraphPatches(
          app,
          ext,
          'nodeCreated',
          () => fn.call(ext, node, app)
        )
        if (result !== undefined) pending.push({ ext, node, result })
      } catch (error) {
        logHookError(ext, 'nodeCreated', [node], error)
      }
    }
  }

  /** Runs one startup step on the given extensions only, in order; returns the ones that threw. */
  const invokeStartupHook = async <T extends StartupHook>(
    extensions: ComfyExtension[],
    method: T,
    ...args: Parameters<ComfyExtensionParamsWithoutApp<T>>
  ): Promise<StartupHookFailure[]> => {
    const failures: StartupHookFailure[] = []
    for (const extension of extensions) {
      if (!extensionStore.isExtensionEnabled(extension.name)) continue
      try {
        const fn: unknown = extension[method]
        if (typeof fn !== 'function') continue
        if (method === 'setup') {
          legacyMenuCompat.setCurrentExtension(extension.name)
          await sidebarTabStore.attributeRegistrationsTo(extension.name, () =>
            captureLegacyGraphPatches(useApp(), extension, method, () =>
              fn.call(
                extension,
                ...args,
                createSetupHookApp(useApp(), extension.name)
              )
            )
          )
        } else {
          await captureLegacyGraphPatches(useApp(), extension, method, () =>
            fn.call(extension, ...args, useApp())
          )
        }
      } catch (error) {
        failures.push({ extension, method, error })
      } finally {
        if (method === 'setup') legacyMenuCompat.setCurrentExtension(null)
      }
    }
    return failures
  }

  return {
    registerExtension,
    registerExtensionNow,
    invokeExtensions,
    invokeExtensionsAsync,
    invokeStartupHook,
    invokeNodeCreated,
    withDeferredNodeCreatedSettlement
  }
}

function logHookError(
  ext: ComfyExtension,
  method: string,
  args: readonly unknown[],
  error: unknown
) {
  console.error(
    `Error calling extension '${ext.name}' method '${method}'`,
    { error },
    { extension: ext },
    { args }
  )
}

interface PendingNodeCreated {
  ext: ComfyExtension
  node: LGraphNode
  result: unknown
}

const NODE_CREATED_SETTLE_CHUNK = 20_000

let deferredNodeCreatedResults: PendingNodeCreated[] | undefined

function withDeferredNodeCreatedSettlement<T>(configure: () => T): T {
  if (deferredNodeCreatedResults) return configure()
  const pending: PendingNodeCreated[] = []
  deferredNodeCreatedResults = pending
  try {
    return configure()
  } finally {
    deferredNodeCreatedResults = undefined
    void handleNodeCreatedRejections(pending)
  }
}

async function handleNodeCreatedRejections(pending: PendingNodeCreated[]) {
  for (
    let start = 0;
    start < pending.length;
    start += NODE_CREATED_SETTLE_CHUNK
  ) {
    if (start > 0) await Promise.resolve()
    for (const { ext, node, result } of pending.slice(
      start,
      start + NODE_CREATED_SETTLE_CHUNK
    )) {
      Promise.resolve(result).catch((error: unknown) =>
        logHookError(ext, 'nodeCreated', [node], error)
      )
    }
  }
}

provideExtensionService(useExtensionService)
