import {
  afterEach,
  beforeEach,
  describe,
  expect,
  it,
  onTestFinished,
  vi
} from 'vitest'
import type { WatchHandle } from 'vue'

import { useToast } from '@/components/ui/toast/toastStore'
import { useCurrentUser } from '@/platform/auth/composables/useCurrentUser'
import { useCommandStore } from '@/platform/keybindings/commandStore'
import { useKeybindingService } from '@/platform/keybindings/keybindingService'
import { useSettingStore } from '@/platform/settings/settingStore'
import { useAboutPanelStore } from '@/stores/aboutPanelStore'
import { useActionBarButtonStore } from '@/stores/actionBarButtonStore'
import { useKeybindingStore } from '@comfyorg/keybindings/keybindingStore'
import { useMenuItemStore } from '@/stores/menuItemStore'
import { useTopbarBadgeStore } from '@/stores/topbarBadgeStore'
import { useWidgetStore } from '@/stores/widgetStore'
import { useBottomPanelStore } from '@/stores/workspace/bottomPanelStore'
import { legacyMenuCompat } from '@/lib/litegraph/src/contextMenuCompat'
import { LGraph, LGraphNode } from '@/lib/litegraph/src/litegraph'
import { useApp } from '@/scripts/appInstance'
import { applyLegacyGraphPatches } from '@/services/legacyGraphPatchCompat'
import { ComfySettingsDialog } from '@/scripts/ui/settings'
import { useExtensionStore } from '@/platform/extensions/stores/extensionStore'
import { useWorkspaceStore } from '@/stores/workspaceStore'
import type { ComfyExtension } from '@/types/comfy'

import { isGraphLoadHookOrigin, useExtensionService } from './extensionService'

vi.mock(import('@/platform/auth/composables/useCurrentUser'))
vi.mock(import('firebase/auth'))

it('keeps a core shortcut and registers the rest of a late extension without an error', async () => {
  const shortcuts = useKeybindingService()
  shortcuts.registerCoreKeybindings()
  const run = vi.fn()
  useExtensionService().registerExtension({
    name: 'Test.Pack',
    commands: [{ id: 'Test.Pack.Run', function: run }],
    keybindings: [
      { commandId: 'Test.Pack.Run', combo: { key: 'b', ctrl: true } },
      { commandId: 'Test.Pack.Run', combo: { key: '8', ctrl: true } }
    ]
  })

  expect(useToast().toasts).toEqual([])
  expect(
    useKeybindingStore().getKeybindingByCommandId(
      'Comfy.Canvas.ToggleSelectedNodes.Bypass'
    )?.combo.key
  ).toBe('b')
  await shortcuts.keybindHandler(
    new KeyboardEvent('keydown', { key: '8', ctrlKey: true })
  )
  expect(run).toHaveBeenCalledOnce()
})

it('runs one extension before core and restores the next shortcut on disposal', async () => {
  const shortcuts = useKeybindingService()
  shortcuts.registerCoreKeybindings()
  const ran: string[] = []
  const command = (id: string) => ({ id, function: () => ran.push(id) })
  const core = 'Comfy.RefreshNodeDefinitions'
  useCommandStore().registerCommand(command(core))
  function register(name: string) {
    return useExtensionService().registerExtension({
      name,
      commands: [command(name)],
      keybindings: [{ commandId: name, combo: { key: 'r' } }]
    })
  }
  const press = () =>
    shortcuts.keybindHandler(new KeyboardEvent('keydown', { key: 'r' }))
  const stopFirst = register('Test.First')
  const stopSecond = register('Test.Second')

  await press()
  stopFirst()
  await press()
  stopSecond()
  await press()

  expect(ran).toEqual(['Test.First', 'Test.Second', core])
  expect(useToast().toasts).toEqual([])
})

describe('extension setting initialization', () => {
  type ValidationSetting = Parameters<
    typeof ComfySettingsDialog.prototype.addSetting<'Comfy.Validation.Workflows'>
  >[0]

  it.for([
    {
      api: 'declarative',
      register: (setting: ValidationSetting) =>
        useExtensionService().registerExtension({
          name: 'test.settings',
          settings: [setting]
        })
    },
    {
      api: 'legacy',
      register: (setting: ValidationSetting) =>
        new ComfySettingsDialog().addSetting(setting)
    }
  ])(
    'defers $api callbacks until the editor is ready',
    async ({ register }) => {
      const store = useSettingStore()
      store.deferExtensionSettingCallbacks(new AbortController().signal)
      const onChange = vi.fn()

      register({
        id: 'Comfy.Validation.Workflows',
        name: 'Validate workflows',
        type: 'boolean',
        defaultValue: false,
        onChange
      })

      expect(store.get('Comfy.Validation.Workflows')).toBe(false)
      expect(onChange).not.toHaveBeenCalled()

      await store.activateExtensionSettingCallbacks()

      expect(onChange).toHaveBeenCalledExactlyOnceWith(false, undefined)
    }
  )
})

describe('invokeExtensionsAsync', () => {
  const HOOK = 'addCustomNodeDefs'
  const noop = () => {}

  // Hooks here return arbitrary values, which the real hook types disallow
  type TestExtension = { name: string; [key: string]: unknown }

  function register(...extensions: TestExtension[]) {
    const store = useExtensionStore()
    for (const ext of extensions) store.registerExtension(ext)
  }

  const invoke = () => useExtensionService().invokeExtensionsAsync(HOOK, {})

  it('only calls extensions that define the hook, in registration order', async () => {
    const calls: string[] = []
    register(
      { name: 'a', [HOOK]: () => void calls.push('a') },
      { name: 'none' },
      { name: 'b', [HOOK]: () => void calls.push('b') }
    )

    await invoke()

    expect(calls).toEqual(['a', 'b'])
  })

  it('invokes every hook synchronously, before any await', () => {
    const calls: string[] = []
    register(
      { name: 'sync', [HOOK]: () => void calls.push('sync') },
      { name: 'async', [HOOK]: async () => void calls.push('async') },
      { name: 'sync2', [HOOK]: () => void calls.push('sync2') }
    )

    void invoke()

    expect(calls).toEqual(['sync', 'async', 'sync2'])
  })

  it('starts hooks concurrently rather than sequentially', async () => {
    const events: string[] = []
    let releaseFirst = noop
    register(
      {
        name: 'slow',
        [HOOK]: async () => {
          events.push('slow:start')
          await new Promise<void>((resolve) => (releaseFirst = resolve))
          events.push('slow:end')
        }
      },
      { name: 'fast', [HOOK]: () => void events.push('fast:start') }
    )

    const done = invoke()
    expect(events).toEqual(['slow:start', 'fast:start'])
    releaseFirst()
    await done
    expect(events).toEqual(['slow:start', 'fast:start', 'slow:end'])
  })

  it('resolves with the results of the hooks that ran, in order', async () => {
    const widgets = { CUSTOM: noop }
    register(
      { name: 'none-first' },
      { name: 'sync', [HOOK]: () => widgets },
      { name: 'a', [HOOK]: async () => 'a-result' },
      { name: 'none-last' },
      { name: 'b', [HOOK]: () => Promise.resolve('b-result') }
    )

    const results = await invoke()

    expect(results).toEqual([widgets, 'a-result', 'b-result'])
    expect(results[0]).toBe(widgets)
  })

  it('keeps falsy but defined sync and async return values', async () => {
    register(
      { name: 'zero', [HOOK]: () => 0 },
      { name: 'false', [HOOK]: () => false },
      { name: 'empty', [HOOK]: () => '' },
      { name: 'null', [HOOK]: () => null },
      { name: 'async-zero', [HOOK]: async () => 0 }
    )

    expect(await invoke()).toEqual([0, false, '', null, 0])
  })

  it('awaits thenables that are not native promises', async () => {
    const order: string[] = []
    register({
      name: 'thenable',
      [HOOK]: () => ({
        then: (resolve: (value: string) => void) => {
          setTimeout(() => {
            order.push('thenable')
            resolve('done')
          }, 0)
        }
      })
    })

    const results = await invoke()

    expect(order).toEqual(['thenable'])
    expect(results).toEqual(['done'])
  })

  it('skips disabled extensions', async () => {
    const hook = vi.fn()
    register({ name: 'off', [HOOK]: hook }, { name: 'on', [HOOK]: hook })
    useExtensionStore().loadDisabledExtensionNames(['off'])

    await invoke()

    expect(hook).toHaveBeenCalledOnce()
  })

  it('calls hooks inherited from the prototype chain', async () => {
    const hook = vi.fn()
    register(Object.create({ [HOOK]: hook }, { name: { value: 'inherited' } }))

    await invoke()

    expect(hook).toHaveBeenCalledOnce()
  })

  it('passes the args plus the app and binds this to the extension', async () => {
    const hook = vi.fn()
    register({ name: 'a', [HOOK]: hook })
    const defs = {}

    await useExtensionService().invokeExtensionsAsync(HOOK, defs)

    expect(hook).toHaveBeenCalledOnce()
    expect(hook.mock.calls[0]).toHaveLength(2)
    expect(hook.mock.calls[0][0]).toBe(defs)
    expect(hook.mock.contexts[0]).toBe(useExtensionStore().extensions[0])
  })

  it('passes a configure hook the configured graph context after the app', async () => {
    const hook = vi.fn()
    register({ name: 'a', afterConfigureGraph: hook })
    const context = { graph: new LGraph(), workflow: null }

    await useExtensionService().invokeExtensionsAsync(
      'afterConfigureGraph',
      [],
      context
    )

    const [missingNodeTypes, app, received] = hook.mock.calls[0]
    expect(missingNodeTypes).toEqual([])
    expect(app).toHaveProperty('loadGraphData')
    expect(received).toBe(context)
  })

  type HookApp = ReturnType<typeof useApp>

  const nestedEntrypoints = [
    {
      entrypoint: 'loadGraphData',
      call: (app: HookApp) => app.loadGraphData()
    },
    {
      entrypoint: 'loadApiJson',
      call: (app: HookApp) => app.loadApiJson({}, 'nested.json')
    }
  ]

  it.for(nestedEntrypoints)(
    'refuses $entrypoint started directly in a graph-load hook',
    async ({ call }) => {
      let nested: Promise<unknown> | undefined
      register({
        name: 'nested-loader',
        beforeLoadGraph: async (app: HookApp) => {
          nested = call(app)
          await nested
        }
      })

      await useExtensionService().invokeExtensionsAsync('beforeLoadGraph')

      await expect(nested).resolves.toBe(false)
    }
  )

  it.for(nestedEntrypoints)(
    'refuses $entrypoint started after an await in a graph-load hook',
    async ({ call }) => {
      let nested: Promise<unknown> | undefined
      register({
        name: 'nested-loader',
        beforeLoadGraph: async (app: HookApp) => {
          await Promise.resolve()
          nested = call(app)
          await nested
        }
      })

      await useExtensionService().invokeExtensionsAsync('beforeLoadGraph')

      await expect(nested).resolves.toBe(false)
    }
  )

  it.for([
    {
      variant: 'directly',
      wrap: (handleFile: HookApp['handleFile']) => handleFile
    },
    {
      variant: 'through an async forwarding wrapper',
      wrap:
        (handleFile: HookApp['handleFile']) =>
        async (...args: Parameters<HookApp['handleFile']>) => {
          await Promise.resolve()
          return handleFile(...args)
        }
    }
  ])(
    'marks a graph-bearing file started $variant through the hook app as hook-originated',
    async ({ wrap }) => {
      const file = new File(
        [JSON.stringify({ version: 0.4, nodes: [], links: [] })],
        'nested.json',
        { type: 'application/json' }
      )
      const app = useApp()
      const handleFile = vi.fn(
        async (
          _handled: File,
          _openSource?: unknown,
          options?: unknown
        ): Promise<false | undefined> =>
          isGraphLoadHookOrigin(options) ? false : void 0
      )
      vi.spyOn(app, 'handleFile').mockImplementation(wrap(handleFile))
      let nested: Promise<unknown> | undefined
      register({
        name: 'hook-file-loader',
        beforeLoadGraph: async (hookApp: HookApp) => {
          await Promise.resolve()
          nested = hookApp.handleFile(file)
          await nested
        }
      })

      await useExtensionService().invokeExtensionsAsync('beforeLoadGraph')

      await expect(nested).resolves.toBe(false)
      expect(handleFile.mock.calls[0][0]).toBe(file)
    }
  )

  it('keeps the options a hook passed to handleFile', async () => {
    const file = new File([], 'hook.json', { type: 'application/json' })
    const onNodeCreated = () => {}
    const app = useApp()
    const handleFile = vi.spyOn(app, 'handleFile').mockResolvedValue(undefined)
    register({
      name: 'options-passing-extension',
      beforeLoadGraph: (hookApp: HookApp) =>
        hookApp.handleFile(file, 'file_drop', {
          deferWarnings: true,
          onNodeCreated
        })
    })

    await useExtensionService().invokeExtensionsAsync('beforeLoadGraph')

    expect(handleFile.mock.calls[0][1]).toBe('file_drop')
    expect(handleFile.mock.calls[0][2]).toMatchObject({
      deferWarnings: true,
      onNodeCreated
    })
  })

  it.for([
    { variant: 'a distinct file', shared: false },
    { variant: 'the same file object', shared: true }
  ])(
    'gives each overlapping call its own origin for $variant',
    async ({ shared }) => {
      const hookFile = new File([], 'hook.json', { type: 'application/json' })
      const independentFile = shared
        ? hookFile
        : new File([], 'independent.json', { type: 'application/json' })
      const app = useApp()
      let forward!: () => void
      const heldForwarding = new Promise<void>((resolve) => {
        forward = resolve
      })
      const origins: Record<string, boolean> = {}
      const entry = (who: string, file: File, options?: unknown) => {
        expect(file).toBeInstanceOf(File)
        origins[who] = isGraphLoadHookOrigin(options)
      }
      vi.spyOn(app, 'handleFile').mockImplementation(
        async (file: File, _openSource?: unknown, options?: unknown) => {
          await heldForwarding
          entry('hook', file, options)
        }
      )
      register({
        name: 'awaiting-extension',
        beforeLoadGraph: (hookApp: HookApp) => hookApp.handleFile(hookFile)
      })

      const dispatch =
        useExtensionService().invokeExtensionsAsync('beforeLoadGraph')
      await Promise.resolve()
      entry('independent', independentFile)
      forward()
      await dispatch

      expect(origins).toEqual({ independent: false, hook: true })
    }
  )

  it('lets a retained hook app load once the hook dispatch has finished', async () => {
    const handleFile = vi
      .spyOn(useApp(), 'handleFile')
      .mockResolvedValue(undefined)
    let retained: HookApp | undefined
    register({
      name: 'retaining-extension',
      afterLoadGraph: (app: HookApp) => {
        retained = app
      }
    })
    await useExtensionService().invokeExtensionsAsync('afterLoadGraph')
    const file = new File([], 'later.png')

    await retained?.handleFile(file)

    expect(handleFile).toHaveBeenCalledWith(file)
  })

  it('does not recurse when a hook wraps a retained entrypoint', async () => {
    const app = useApp()
    const loadGraphData = vi
      .spyOn(app, 'loadGraphData')
      .mockResolvedValue(undefined)
    register({
      name: 'wrapping-extension',
      beforeLoadGraph: (hookApp: HookApp) => {
        const retained = hookApp.loadGraphData
        hookApp.loadGraphData = async function (...args) {
          await retained.apply(this, args)
          return false
        }
      }
    })

    await useExtensionService().invokeExtensionsAsync('beforeLoadGraph')

    await expect(app.loadGraphData()).resolves.toBe(false)
    expect(loadGraphData).toHaveBeenCalledOnce()
  })

  it('silently ignores a non-function property of the same name', async () => {
    const after = vi.fn()
    register(
      { name: 'not-fn', [HOOK]: 'nope' },
      { name: 'after', [HOOK]: after }
    )

    await invoke()

    expect(after).toHaveBeenCalledOnce()
    expect(console.error).not.toHaveBeenCalled()
  })

  it('logs a throwing sync hook and still runs the others', async () => {
    const before = vi.fn()
    const after = vi.fn()
    register(
      { name: 'before', [HOOK]: before },
      {
        name: 'sync-throw',
        [HOOK]: () => {
          throw new Error('sync boom')
        }
      },
      { name: 'after', [HOOK]: after }
    )

    await invoke()

    expect(before).toHaveBeenCalledOnce()
    expect(after).toHaveBeenCalledOnce()
    expect(console.error).toHaveBeenCalledOnce()
    expect(vi.mocked(console.error).mock.calls[0][0]).toBe(
      `Error calling extension 'sync-throw' method '${HOOK}'`
    )
  })

  it('logs a rejecting async hook without failing the others', async () => {
    const after = vi.fn(async () => 'ok')
    register(
      { name: 'async-reject', [HOOK]: () => Promise.reject(new Error('nope')) },
      { name: 'after', [HOOK]: after }
    )

    const results = await invoke()

    expect(after).toHaveBeenCalledOnce()
    expect(results).toEqual([undefined, 'ok'])
    expect(console.error).toHaveBeenCalledOnce()
    expect(vi.mocked(console.error).mock.calls[0][0]).toBe(
      `Error calling extension 'async-reject' method '${HOOK}'`
    )
  })

  it('subscribes to a thenable once when another hook rejects', async () => {
    const then = vi.fn((resolve: (value: string) => void) => resolve('done'))
    register(
      { name: 'thenable', [HOOK]: () => ({ then }) },
      { name: 'async-reject', [HOOK]: () => Promise.reject(new Error('nope')) }
    )

    const results = await invoke()

    expect(results).toEqual(['done', undefined])
    expect(then).toHaveBeenCalledOnce()
  })

  it('subscribes to a callable thenable once when another hook rejects', async () => {
    const then = vi.fn((resolve: (value: string) => void) => resolve('done'))
    const callableThenable = Object.assign(() => {}, { then })
    register(
      { name: 'callable', [HOOK]: () => callableThenable },
      { name: 'async-reject', [HOOK]: () => Promise.reject(new Error('nope')) }
    )

    const results = await invoke()

    expect(results).toEqual(['done', undefined])
    expect(then).toHaveBeenCalledOnce()
  })

  it('logs a rejection while another hook is still pending', async () => {
    let release = noop
    register(
      {
        name: 'slow',
        [HOOK]: () =>
          new Promise<void>((resolve) => {
            release = resolve
          })
      },
      { name: 'first-reject', [HOOK]: () => Promise.reject(new Error('one')) },
      { name: 'second-reject', [HOOK]: () => Promise.reject(new Error('two')) }
    )

    const results = invoke()
    await vi.waitFor(() => expect(console.error).toHaveBeenCalledTimes(2))
    release()

    expect(await results).toEqual([undefined, undefined, undefined])
    expect(
      vi.mocked(console.error).mock.calls.map(([message]) => message)
    ).toEqual([
      `Error calling extension 'first-reject' method '${HOOK}'`,
      `Error calling extension 'second-reject' method '${HOOK}'`
    ])
  })

  it('blames the rejecting hook after a hook whose then getter throws', async () => {
    const throwingThen = {}
    Object.defineProperty(throwingThen, 'then', {
      get() {
        throw new Error('then getter')
      }
    })
    register(
      { name: 'bad-then', [HOOK]: () => throwingThen },
      { name: 'async-reject', [HOOK]: () => Promise.reject(new Error('nope')) }
    )

    await invoke()

    expect(
      vi.mocked(console.error).mock.calls.map(([message]) => message)
    ).toEqual([
      `Error calling extension 'bad-then' method '${HOOK}'`,
      `Error calling extension 'async-reject' method '${HOOK}'`
    ])
  })

  it('isolates a throwing getter', async () => {
    const after = vi.fn()
    const getterExt: TestExtension = { name: 'getter' }
    Object.defineProperty(getterExt, HOOK, {
      enumerable: true,
      get() {
        throw new Error('getter boom')
      }
    })
    register(getterExt, { name: 'after', [HOOK]: after })

    await invoke()

    expect(after).toHaveBeenCalledOnce()
    expect(console.error).toHaveBeenCalledOnce()
    expect(vi.mocked(console.error).mock.calls[0][0]).toBe(
      `Error calling extension 'getter' method '${HOOK}'`
    )
  })

  it('isolates a Proxy whose get trap throws', async () => {
    const after = vi.fn()
    const proxied = new Proxy(
      { name: 'proxy' },
      {
        get(target, key) {
          if (key === HOOK) throw new Error('get boom')
          return Reflect.get(target, key)
        }
      }
    )
    register(proxied, { name: 'after', [HOOK]: after })

    await invoke()

    expect(after).toHaveBeenCalledOnce()
    expect(console.error).toHaveBeenCalledOnce()
  })

  it('picks up a hook added by an earlier extension during the same call', async () => {
    const late = vi.fn()
    const lateExt: TestExtension = { name: 'late' }
    register(
      {
        name: 'installer',
        [HOOK]: () => {
          lateExt[HOOK] = late
        }
      },
      lateExt
    )

    await invoke()

    expect(late).toHaveBeenCalledOnce()
  })

  it('works on a snapshot of the enabled extensions', async () => {
    const added = vi.fn()
    register({
      name: 'registrar',
      [HOOK]: () =>
        useExtensionStore().registerExtension({ name: 'added', [HOOK]: added })
    })

    await invoke()

    expect(added).not.toHaveBeenCalled()
  })

  it('awaits only hook results that can settle later', async () => {
    const all = Array.from({ length: 1000 }, (_, i): TestExtension => {
      if (i === 0) return { name: `ext-${i}`, [HOOK]: async () => 'async' }
      if (i === 300) return { name: `ext-${i}`, [HOOK]: () => undefined }
      return i % 300 === 0
        ? { name: `ext-${i}`, [HOOK]: () => 'sync' }
        : { name: `ext-${i}` }
    })
    register(...all)
    const promiseAll = vi.spyOn(Promise, 'all')

    const results = await invoke()

    expect(results).toEqual(['async', undefined, 'sync', 'sync'])
    const [pending] = promiseAll.mock.calls[0]
    expect([...pending]).toHaveLength(3)
  })

  describe('legacy menu compat tracking for setup', () => {
    it('sets the current extension while setup runs and clears it afterwards', async () => {
      const events: string[] = []
      vi.spyOn(legacyMenuCompat, 'setCurrentExtension').mockImplementation(
        (name) => void events.push(`current:${name}`)
      )
      register(
        { name: 'a', setup: () => void events.push('setup:a') },
        { name: 'none' }
      )

      await useExtensionService().invokeExtensionsAsync('setup')

      expect(events).toEqual(['current:a', 'setup:a', 'current:null'])
    })

    it('clears the current extension when setup throws', async () => {
      const spy = vi.spyOn(legacyMenuCompat, 'setCurrentExtension')
      register({
        name: 'bad',
        setup: () => {
          throw new Error('boom')
        }
      })

      await useExtensionService().invokeExtensionsAsync('setup')

      expect(spy.mock.calls).toEqual([['bad'], [null]])
      expect(console.error).toHaveBeenCalledOnce()
    })

    it('clears the current extension when setup rejects, without failing others', async () => {
      const spy = vi.spyOn(legacyMenuCompat, 'setCurrentExtension')
      const after = vi.fn()
      register(
        { name: 'bad', setup: () => Promise.reject(new Error('nope')) },
        { name: 'after', setup: after }
      )

      await useExtensionService().invokeExtensionsAsync('setup')

      expect(after).toHaveBeenCalledOnce()
      expect(spy.mock.calls).toContainEqual([null])
      expect(console.error).toHaveBeenCalledOnce()
    })

    it('passes the app once to setup hooks', async () => {
      const setup = vi.fn()
      register({ name: 'a', setup })

      await useExtensionService().invokeExtensionsAsync('setup')

      expect(setup).toHaveBeenCalledOnce()
      expect(setup.mock.calls[0]).toHaveLength(1)
    })
  })
})

describe('sidebar tab attribution during setup', () => {
  type SetupApp = ReturnType<typeof useApp>
  type TabRegistrar = (setupApp: SetupApp, id: string) => void

  const tab = (id: string) => ({
    id,
    title: id,
    type: 'vue' as const,
    component: {}
  })
  const viaSetupArgument: TabRegistrar = (setupApp, id) =>
    setupApp.extensionManager.registerSidebarTab(tab(id))
  const viaImportedApp: TabRegistrar = (_setupApp, id) =>
    useApp().extensionManager.registerSidebarTab(tab(id))

  let restoreManager = () => {}
  beforeEach(() => {
    const app = useApp()
    const original = Object.getOwnPropertyDescriptor(app, 'extensionManager')
    Object.defineProperty(app, 'extensionManager', {
      configurable: true,
      value: useWorkspaceStore()
    })
    restoreManager = () => {
      if (original) Object.defineProperty(app, 'extensionManager', original)
      else delete (app as Partial<typeof app>).extensionManager
    }
  })
  afterEach(() => restoreManager())

  const sourceOf = (id: string) =>
    useWorkspaceStore().sidebarTab.getSourceExtensionName(id)

  it.for([
    { via: 'setup argument', register: viaSetupArgument, late: false },
    { via: 'imported app', register: viaImportedApp, late: false },
    { via: 'setup argument', register: viaSetupArgument, late: true },
    { via: 'imported app', register: viaImportedApp, late: true }
  ])(
    'attributes a tab registered through the $via (late-loaded: $late)',
    async ({ register, late }) => {
      const extension: ComfyExtension = {
        name: 'agent.tools.sidebar',
        setup: (setupApp: SetupApp) => register(setupApp, 'agent-tab')
      }
      useExtensionStore().registerExtension(extension)

      if (late)
        await useExtensionService().invokeStartupHook([extension], 'setup')
      else await useExtensionService().invokeExtensionsAsync('setup')

      expect(sourceOf('agent-tab')).toBe('agent.tools.sidebar')
    }
  )

  it('does not attribute an imported-app tab registered after an await to a concurrent setup', async () => {
    useExtensionStore().registerExtension({
      name: 'Manual.Sidebar',
      setup: async (setupApp: SetupApp) => {
        await Promise.resolve()
        viaImportedApp(setupApp, 'manual-tab')
      }
    })
    useExtensionStore().registerExtension({
      name: 'agent.tools.sidebar',
      setup: (setupApp: SetupApp) => viaImportedApp(setupApp, 'agent-tab')
    })

    await useExtensionService().invokeExtensionsAsync('setup')

    expect(sourceOf('agent-tab')).toBe('agent.tools.sidebar')
    expect(sourceOf('manual-tab')).toBeUndefined()
  })
})

describe('graph patches from late-loaded startup hooks', () => {
  it.for(['init', 'setup'] as const)(
    'replays a graph patch from a late %s onto the next root graph',
    async (hook) => {
      const app = useApp()
      const bootGraph = new LGraph()
      const original = Reflect.get(app, 'rootGraphInternal')
      Reflect.set(app, 'rootGraphInternal', bootGraph)
      onTestFinished(() => {
        Reflect.set(app, 'rootGraphInternal', original)
      })
      const added = vi.fn()
      const extension: ComfyExtension = {
        name: `late.${hook}.patcher`,
        [hook]: () => {
          useApp().rootGraph.onNodeAdded = added
        }
      }
      useExtensionStore().registerExtension(extension)

      await useExtensionService().invokeStartupHook([extension], hook)
      const nextGraph = new LGraph()
      applyLegacyGraphPatches(app, nextGraph)
      Reflect.set(app, 'rootGraphInternal', nextGraph)
      const node = new LGraphNode('added')
      nextGraph.onNodeAdded?.(node)

      expect(added).toHaveBeenCalledWith(node)
    }
  )
})

describe('holding new extensions', () => {
  it('keeps extensions registered while holding aside, in order, without calling them', () => {
    const init = vi.fn()
    useExtensionStore().holdNewCustomNodes()

    useExtensionService().registerExtension({ name: 'a', init })
    useExtensionService().registerExtension({ name: 'b' })

    expect(useExtensionStore().isHoldingCustomNodes).toBe(true)
    expect(useExtensionStore().isExtensionInstalled('a')).toBe(false)
    expect(
      useExtensionStore()
        .stopHoldingCustomNodes()
        .map(({ name }) => name)
    ).toEqual(['a', 'b'])
    expect(init).not.toHaveBeenCalled()
  })

  it('hands over what was held so far and goes on holding', () => {
    useExtensionStore().holdNewCustomNodes()
    useExtensionService().registerExtension({ name: 'first' })

    const taken = useExtensionStore().takeHeldCustomNodes()
    useExtensionService().registerExtension({ name: 'second' })

    expect(taken.map(({ name }) => name)).toEqual(['first'])
    expect(useExtensionStore().isExtensionInstalled('second')).toBe(false)
    expect(
      useExtensionStore()
        .stopHoldingCustomNodes()
        .map(({ name }) => name)
    ).toEqual(['second'])
  })

  it('drops a held extension whose disposer runs before holding stops', () => {
    useExtensionStore().holdNewCustomNodes()
    const dispose = useExtensionService().registerExtension({ name: 'gone' })

    dispose()

    expect(useExtensionStore().stopHoldingCustomNodes()).toEqual([])
  })

  it('registers as always once holding stops', () => {
    useExtensionStore().holdNewCustomNodes()
    useExtensionStore().stopHoldingCustomNodes()

    useExtensionService().registerExtension({ name: 'after' })

    expect(useExtensionStore().isHoldingCustomNodes).toBe(false)
    expect(useExtensionStore().isExtensionInstalled('after')).toBe(true)
  })

  it('registers an extension on demand while holding goes on', () => {
    useExtensionStore().holdNewCustomNodes()

    useExtensionService().registerExtensionNow({ name: 'now' })

    expect(useExtensionStore().isExtensionInstalled('now')).toBe(true)
    expect(useExtensionStore().isHoldingCustomNodes).toBe(true)
  })
})

describe('invokeStartupHook', () => {
  it('runs one startup step on the given extensions only, one after another, with the app', async () => {
    const events: string[] = []
    const a = {
      name: 'a',
      init: async () => {
        await Promise.resolve()
        events.push('a')
      }
    }
    const b = { name: 'b', init: vi.fn(() => void events.push('b')) }
    const other = { name: 'other', init: vi.fn() }
    useExtensionStore().registerExtension(other)

    await useExtensionService().invokeStartupHook([a, b], 'init')

    expect(events).toEqual(['a', 'b'])
    expect(b.init).toHaveBeenCalledWith(useApp())
    expect(other.init).not.toHaveBeenCalled()
  })

  it('skips a disabled extension', async () => {
    const setup = vi.fn()
    useExtensionStore().loadDisabledExtensionNames(['off'])

    await useExtensionService().invokeStartupHook(
      [{ name: 'off', setup }],
      'setup'
    )

    expect(setup).not.toHaveBeenCalled()
  })

  it('returns a throwing step and runs the rest', async () => {
    const error = new Error('boom')
    const after = vi.fn()
    const bad = {
      name: 'bad',
      setup: () => {
        throw error
      }
    }

    const failures = await useExtensionService().invokeStartupHook(
      [bad, { name: 'after', setup: after }],
      'setup'
    )

    expect(after).toHaveBeenCalledOnce()
    expect(failures).toEqual([{ extension: bad, method: 'setup', error }])
  })

  it('returns an extension whose step cannot be read and runs the rest', async () => {
    const error = new Error('getter')
    const after = vi.fn()
    const bad: ComfyExtension = {
      name: 'bad',
      get init(): never {
        throw error
      }
    }

    const failures = await useExtensionService().invokeStartupHook(
      [bad, { name: 'after', init: after }],
      'init'
    )

    expect(after).toHaveBeenCalledOnce()
    expect(failures).toEqual([{ extension: bad, method: 'init', error }])
  })

  it('passes the step its arguments before the app', async () => {
    const addCustomNodeDefs = vi.fn()
    const defs = {}

    await useExtensionService().invokeStartupHook(
      [{ name: 'a', addCustomNodeDefs }],
      'addCustomNodeDefs',
      defs
    )

    expect(addCustomNodeDefs).toHaveBeenCalledWith(defs, useApp())
  })
})

describe('registerExtension auth hooks', () => {
  function createAuthEvents() {
    const listeners = {
      resolved: new Set<(user: { id: string }) => void>(),
      refreshed: new Set<() => void>(),
      logout: new Set<() => void>()
    }
    function subscribe<T>(set: Set<T>, callback: T): WatchHandle {
      set.add(callback)
      const stop = () => void set.delete(callback)
      return Object.assign(stop, { stop, pause: vi.fn(), resume: vi.fn() })
    }
    const currentUser = useCurrentUser()
    vi.mocked(currentUser.onUserResolved).mockImplementation((callback) =>
      subscribe(listeners.resolved, callback)
    )
    vi.mocked(currentUser.onTokenRefreshed).mockImplementation((callback) =>
      subscribe(listeners.refreshed, callback)
    )
    vi.mocked(currentUser.onUserLogout).mockImplementation((callback) =>
      subscribe(listeners.logout, callback)
    )
    return {
      emit() {
        listeners.resolved.forEach((callback) => callback({ id: 'user-1' }))
        listeners.refreshed.forEach((callback) => callback())
        listeners.logout.forEach((callback) => callback())
      }
    }
  }

  it('keeps exactly one of each auth hook after dispose, re-registration and a stale dispose', () => {
    const authEvents = createAuthEvents()
    const extension = {
      name: 'auth-hooks',
      onAuthUserResolved: vi.fn(),
      onAuthTokenRefreshed: vi.fn(),
      onAuthUserLogout: vi.fn()
    }
    const service = useExtensionService()

    const dispose = service.registerExtension(extension)
    dispose()
    service.registerExtension(extension)
    dispose()
    authEvents.emit()

    expect(extension.onAuthUserResolved).toHaveBeenCalledOnce()
    expect(extension.onAuthTokenRefreshed).toHaveBeenCalledOnce()
    expect(extension.onAuthUserLogout).toHaveBeenCalledOnce()
    expect(useExtensionStore().isExtensionInstalled('auth-hooks')).toBe(true)
  })
})

describe('a disabled extension', () => {
  function extension(name: string) {
    const getCustomWidgets = vi.fn(async () => ({}))
    const onAuthUserResolved = vi.fn()
    const tab: NonNullable<ComfyExtension['bottomPanelTabs']>[number] = {
      id: `${name}.tab`,
      type: 'custom',
      render: () => {}
    }
    const topbarBadge = { text: `${name} topbar` }
    const aboutBadge = { label: `${name} about`, url: 'https://x', icon: 'i' }
    const ext: ComfyExtension = {
      name,
      commands: [{ id: `${name}.cmd`, function: vi.fn() }],
      keybindings: [{ commandId: `${name}.cmd`, combo: { key: 'k' } }],
      menuCommands: [{ path: ['Extensions'], commands: [`${name}.cmd`] }],
      settings: [
        {
          id: 'Comfy.Validation.Workflows',
          name: 'A setting',
          type: 'boolean',
          defaultValue: false
        }
      ],
      bottomPanelTabs: [tab],
      actionBarButtons: [{ icon: 'icon', onClick: vi.fn() }],
      topbarBadges: [topbarBadge],
      aboutPageBadges: [aboutBadge],
      getCustomWidgets,
      onAuthUserResolved
    }
    return { ext, tab, topbarBadge, aboutBadge, onAuthUserResolved }
  }

  function afterCore(disabled: string[]) {
    useExtensionStore().captureCoreExtensions()
    useExtensionStore().loadDisabledExtensionNames(disabled)
  }

  function resolveUser() {
    const { onUserResolved } = vi.mocked(useCurrentUser())
    for (const [callback] of onUserResolved.mock.calls) callback({ id: 'u' })
  }

  it('adds no commands, keybindings, menu entries, panels, buttons, badges or auth hooks when third-party', async () => {
    afterCore(['off'])
    const off = extension('off')

    useExtensionService().registerExtension(off.ext)
    await Promise.resolve()
    resolveUser()

    expect(useExtensionStore().isExtensionInstalled('off')).toBe(true)
    expect(useCommandStore().isRegistered('off.cmd')).toBe(false)
    expect(useKeybindingStore().getKeybindingByCommandId('off.cmd')).toBe(
      undefined
    )
    expect(useMenuItemStore().menuItems).toEqual([])
    expect(useBottomPanelStore().panels.terminal.tabs).toEqual([])
    expect(useActionBarButtonStore().buttons).toEqual([])
    expect(useTopbarBadgeStore().badges).not.toContainEqual(off.topbarBadge)
    expect(useAboutPanelStore().badges).not.toContainEqual(off.aboutBadge)
    expect(off.onAuthUserResolved).not.toHaveBeenCalled()
  })

  it('keeps its setting definitions and widget types, which saved workflows and core code read', async () => {
    afterCore(['off'])
    const widget = () => undefined

    useExtensionService().registerExtension({
      ...extension('off').ext,
      getCustomWidgets: async () => ({ DISABLED_EXTENSION_WIDGET: widget })
    })
    await Promise.resolve()

    expect(
      useSettingStore().settingsById['Comfy.Validation.Workflows']
    ).toBeDefined()
    expect(useWidgetStore().widgets.get('DISABLED_EXTENSION_WIDGET')).toBe(
      widget
    )
  })

  it('keeps everything for a disabled core extension, whose commands core UI calls', async () => {
    useExtensionStore().loadDisabledExtensionNames(['core.off'])
    const core = extension('core.off')

    useExtensionService().registerExtension(core.ext)
    useExtensionStore().captureCoreExtensions()
    await Promise.resolve()

    expect(useCommandStore().isRegistered('core.off.cmd')).toBe(true)
    expect(useActionBarButtonStore().buttons).toHaveLength(1)
    expect(useTopbarBadgeStore().badges).toContainEqual(core.topbarBadge)
    expect(useAboutPanelStore().badges).toContainEqual(core.aboutBadge)
  })

  it('keeps everything for an enabled third-party extension', async () => {
    afterCore(['off'])
    const on = extension('on')

    useExtensionService().registerExtension(on.ext)
    await Promise.resolve()
    resolveUser()

    expect(useCommandStore().isRegistered('on.cmd')).toBe(true)
    expect(
      useKeybindingStore().getKeybindingByCommandId('on.cmd')
    ).toBeDefined()
    expect(useMenuItemStore().menuItems).not.toEqual([])
    expect(useBottomPanelStore().panels.terminal.tabs).toEqual([on.tab])
    expect(useActionBarButtonStore().buttons).toHaveLength(1)
    expect(useTopbarBadgeStore().badges).toContainEqual(on.topbarBadge)
    expect(useAboutPanelStore().badges).toContainEqual(on.aboutBadge)
    expect(on.onAuthUserResolved).toHaveBeenCalledOnce()
  })

  it('lets an enabled extension run its own command while its settings and widgets initialize', async () => {
    afterCore(['off'])
    const run = vi.fn()
    const execute = async (): Promise<void> => {
      await useCommandStore().execute('on.cmd')
    }

    useExtensionService().registerExtension({
      name: 'on',
      commands: [{ id: 'on.cmd', function: run }],
      settings: [
        {
          id: 'Comfy.Validation.Workflows',
          name: 'A setting',
          type: 'boolean',
          defaultValue: false,
          onChange: execute
        }
      ],
      getCustomWidgets: async () => {
        await execute()
        return {}
      }
    })
    await Promise.resolve()

    expect(run).toHaveBeenCalledTimes(2)
  })

  it('unregisters on dispose like any other extension', () => {
    afterCore(['off'])
    const dispose = useExtensionService().registerExtension(
      extension('off').ext
    )

    dispose()

    expect(useExtensionStore().isExtensionInstalled('off')).toBe(false)
  })
})

describe('nodeCreated', () => {
  it('runs hooks synchronously and logs a rejection from a later batch chunk', async () => {
    const events: string[] = []
    const failure = new Error('last node failed')
    const nodeCount = 20_001
    let calls = 0
    useExtensionStore().registerExtension({
      name: 'rejects-last',
      async nodeCreated() {
        calls++
        if (calls === nodeCount) throw failure
      }
    })
    useExtensionStore().registerExtension({
      name: 'records',
      nodeCreated: () => void events.push('nodeCreated')
    })
    const service = useExtensionService()
    const node = new LGraphNode('test')

    Array.from({ length: nodeCount }, () => service.invokeNodeCreated(node))
    events.push('configured')

    expect(events.at(-1)).toBe('configured')
    expect(events).toHaveLength(nodeCount + 1)
    await vi.waitFor(() =>
      expect(console.error).toHaveBeenCalledExactlyOnceWith(
        "Error calling extension 'rejects-last' method 'nodeCreated'",
        { error: failure },
        expect.anything(),
        expect.anything()
      )
    )
  })
})
