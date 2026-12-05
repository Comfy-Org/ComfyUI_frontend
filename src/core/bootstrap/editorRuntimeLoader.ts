import { shallowRef } from 'vue'
import type { App, ShallowRef } from 'vue'
import type { Pinia } from 'pinia'
import type { Router } from 'vue-router'

import { isCloud } from '@/platform/distribution/types'
import { reportError } from '@comfyorg/telemetry/reportError'

import type { EditorRuntime } from './editorRuntime'

const AUTH_PAGE_PATHS: ReadonlySet<string> = new Set([
  '/cloud/login',
  '/cloud/signup',
  '/cloud/forgot-password'
])

function importEditorRuntime() {
  return import('./editorRuntime')
}

type EditorRuntimeModule = Awaited<ReturnType<typeof importEditorRuntime>>

const runtime = shallowRef<EditorRuntime>()
let download: Promise<EditorRuntimeModule> | undefined
let install: Promise<EditorRuntime> | undefined

/** Whether the page at `path` renders before the editor runtime is installed. */
export function defersEditorRuntime(path: string): boolean {
  return isCloud && AUTH_PAGE_PATHS.has(path)
}

function downloadEditorRuntime(): Promise<EditorRuntimeModule> {
  download ??= importEditorRuntime().catch((error: unknown) => {
    download = undefined
    throw error
  })
  return download
}

/** Starts fetching the editor runtime without installing it. */
export function preloadEditorRuntime(): void {
  void downloadEditorRuntime().catch(() => undefined)
}

/** Installs the editor runtime once; every caller gets the same install. */
export function ensureEditorRuntime(
  app: App,
  pinia: Pinia
): Promise<EditorRuntime> {
  install ??= downloadEditorRuntime().then(
    ({ startEditorRuntime }) => {
      runtime.value = startEditorRuntime(app, pinia)
      return runtime.value
    },
    (error: unknown) => {
      install = undefined
      throw error
    }
  )
  return install
}

/** The installed editor runtime, or undefined before it is installed. */
export function useEditorRuntime(): Readonly<
  ShallowRef<EditorRuntime | undefined>
> {
  return runtime
}

/** Holds navigation to every page `defersEditorRuntime` does not name until the editor runtime is installed. */
export function requireEditorRuntime(
  router: Router,
  app: App,
  pinia: Pinia
): void {
  router.beforeEach(async (to) => {
    if (!defersEditorRuntime(to.path)) await ensureEditorRuntime(app, pinia)
  })
}

function afterNextPaint(callback: () => void): void {
  requestAnimationFrame(() => setTimeout(callback))
}

/** Installs the editor runtime once the first page has painted. */
export function installEditorRuntimeAfterPaint(
  router: Router,
  app: App,
  pinia: Pinia
): void {
  const stop = router.afterEach((_to, _from, failure) => {
    if (failure) return
    stop()
    afterNextPaint(() => {
      void ensureEditorRuntime(app, pinia).catch((error: unknown) =>
        reportError(error, {
          surface: 'platform',
          errorType: 'failure_installing_editor_runtime'
        })
      )
    })
  })
}
