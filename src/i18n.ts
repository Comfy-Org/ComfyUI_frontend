import { watchEffect } from 'vue'
import type { WatchStopHandle } from 'vue'
import { createI18n } from 'vue-i18n'
import type { PluralizationRule } from 'vue-i18n'

import {
  getDefaultLocale,
  localeDefinitions,
  resolveSupportedLocale,
} from '@/locales/localeConfig'
import type { SupportedLocale } from '@/locales/localeConfig'
import { RUSSIAN_PLURAL_FORM_COUNT } from '@/i18nPluralForms'
import { normalizeI18nKey } from '@/utils/formatUtil'

import enCommands from './locales/en/commands.json' with { type: 'json' }
import en from './locales/en/main.json' with { type: 'json' }
import enNodes from './locales/en/nodeDefs.json' with { type: 'json' }
import enSettings from './locales/en/settings.json' with { type: 'json' }

export { resolveSupportedLocale }

function buildLocale<
  M extends Record<string, unknown>,
  N extends Record<string, unknown>,
  C extends Record<string, unknown>,
  S extends Record<string, unknown>,
>(main: M, nodes: N, commands: C, settings: S) {
  return {
    ...main,
    nodeDefs: nodes,
    commands: commands,
    settings: settings,
  } as M & { nodeDefs: N; commands: C; settings: S }
}

const loadedLocales = new Set<string>(['en'])

const loadingLocales = new Map<string, Promise<void>>()

const customNodesI18nData: Record<string, unknown> = {}

export async function loadLocale(locale: SupportedLocale): Promise<void> {
  if (loadedLocales.has(locale)) {
    return
  }

  const existingLoad = loadingLocales.get(locale)
  if (existingLoad) {
    await existingLoad
    return
  }

  const loaders = localeDefinitions[locale].loaders
  if (!loaders) {
    return
  }

  const loadPromise = (async () => {
    try {
      const [main, nodes, commands, settings] = await Promise.all([
        loaders.main(),
        loaders.nodeDefs(),
        loaders.commands(),
        loaders.settings(),
      ])

      const messages = buildLocale(
        main.default,
        nodes.default,
        commands.default,
        settings.default,
      )

      i18n.global.setLocaleMessage(locale, messages as LocaleMessages)
      loadedLocales.add(locale)

      if (customNodesI18nData[locale]) {
        i18n.global.mergeLocaleMessage(locale, customNodesI18nData[locale])
      }
    } catch (error) {
      console.error(`Failed to load locale "${locale}":`, error)
      throw error
    } finally {
      loadingLocales.delete(locale)
    }
  })()

  loadingLocales.set(locale, loadPromise)
  await loadPromise
}

export async function setActiveLocale(
  input: string | readonly string[] | null | undefined,
): Promise<SupportedLocale> {
  const resolved = resolveSupportedLocale(input)
  if (typeof input === 'string' && input && input !== resolved) {
    console.warn(`Locale "${input}" not shipped; using "${resolved}"`)
  }
  await loadLocale(resolved)
  i18n.global.locale.value = resolved
  return resolved
}

export function mergeCustomNodesI18n(i18nData: Record<string, unknown>): void {
  for (const key of Object.keys(customNodesI18nData)) {
    delete customNodesI18nData[key]
  }
  Object.assign(customNodesI18nData, i18nData)

  for (const [locale, message] of Object.entries(i18nData)) {
    if (loadedLocales.has(locale)) {
      i18n.global.mergeLocaleMessage(locale, message)
    }
  }
}

export type NodeDefTextField = 'display_name' | 'description'

const backendNodeText = new Map<
  string,
  Partial<Record<NodeDefTextField, string>>
>()

export function setBackendNodeText(
  defs: Iterable<{
    name?: unknown
    display_name?: unknown
    description?: unknown
  }>,
): void {
  backendNodeText.clear()
  for (const def of defs) {
    if (typeof def.name !== 'string') continue
    const entry: Partial<Record<NodeDefTextField, string>> = {}
    if (typeof def.display_name === 'string' && def.display_name) {
      entry.display_name = def.display_name
    }
    if (typeof def.description === 'string' && def.description) {
      entry.description = def.description
    }
    if (entry.display_name ?? entry.description)
      backendNodeText.set(def.name, entry)
  }
}

function customNodesProvide(nodeName: string, path: string): boolean {
  const data = customNodesI18nData[i18n.global.locale.value]
  if (typeof data !== 'object' || data === null) return false
  const nodeDefs = (data as Record<string, unknown>)['nodeDefs']
  if (typeof nodeDefs !== 'object' || nodeDefs === null) return false

  for (const candidate of nodeDefKeyCandidates(nodeName)) {
    let cursor: unknown = nodeDefs
    for (const segment of `${candidate}.${path}`.split('.')) {
      if (typeof cursor !== 'object' || cursor === null) {
        cursor = undefined
        break
      }
      cursor = (cursor as Record<string, unknown>)[segment]
    }
    if (typeof cursor === 'string') return true
  }
  return false
}

function nodeDefKeyCandidates(nodeName: string): string[] {
  const normalized = normalizeI18nKey(nodeName)
  return normalized === nodeName ? [normalized] : [normalized, nodeName]
}

type MessageReader = (key: string, fallbackMessage: string) => string

function translateNodeDefText(
  nodeName: string,
  path: string,
  fallback: string,
  read: MessageReader,
): string {
  for (const candidate of nodeDefKeyCandidates(nodeName)) {
    const key = `nodeDefs.${candidate}.${path}`
    if (te(key)) return read(key, fallback)
  }
  return fallback
}

function resolveNodeDefPath(
  nodeName: string,
  path: string,
  backend: string | undefined,
  fallback: string,
  read: MessageReader,
): string {
  if (customNodesProvide(nodeName, path)) {
    return translateNodeDefText(nodeName, path, fallback, read)
  }
  if (i18n.global.locale.value === 'en' && backend !== undefined) return backend

  return translateNodeDefText(nodeName, path, fallback, read)
}

export function resolveNodeDefText(
  field: NodeDefTextField,
  nodeName: string,
  backendValue?: string,
): string {
  const backend = backendValue ?? backendNodeText.get(nodeName)?.[field]
  const fallback = backend ?? (field === 'display_name' ? nodeName : '')

  return resolveNodeDefPath(nodeName, field, backend, fallback, st)
}

export type NodeDefSlotTextField = 'name' | 'tooltip'

function slotMessageReader(field: NodeDefSlotTextField): MessageReader {
  return field === 'tooltip' ? stRaw : st
}

export function resolveNodeDefSlotText(
  field: NodeDefSlotTextField,
  nodeName: string,
  slot: string | number,
  backendValue?: string,
  fallbackValue = '',
): string {
  const slotPath =
    typeof slot === 'string'
      ? `inputs.${normalizeI18nKey(slot)}`
      : `outputs.${slot}`

  return resolveNodeDefPath(
    nodeName,
    `${slotPath}.${field}`,
    backendValue,
    backendValue ?? fallbackValue,
    slotMessageReader(field),
  )
}

type LocaleMessages = typeof en & {
  nodeDefs: typeof enNodes
  commands: typeof enCommands
  settings: typeof enSettings
}

export const FALLBACK_LOCALE = 'en'

const russianPluralRules = new Intl.PluralRules('ru')

const russianPluralRule: PluralizationRule = (
  choice,
  choicesLength,
  defaultRule,
) => {
  if (choicesLength !== RUSSIAN_PLURAL_FORM_COUNT) {
    return defaultRule ? defaultRule(choice, choicesLength) : 0
  }

  switch (russianPluralRules.select(choice)) {
    case 'one':
      return 0
    case 'few':
      return 1
    case 'many':
      return 2
    default:
      return 3
  }
}

function createAppI18n() {
  const messages: Partial<Record<SupportedLocale, LocaleMessages>> = {
    en: buildLocale(en, enNodes, enCommands, enSettings),
  }
  return createI18n({
    legacy: false,
    locale: getDefaultLocale(),
    fallbackLocale: FALLBACK_LOCALE,
    escapeParameter: true,
    pluralRules: { ru: russianPluralRule },
    messages,
    missingWarn: /^(?!settings\.Comfy_Locale\.options\.).+/,
    fallbackWarn: /^(?!settings\.Comfy_Locale\.options\.).+/,
  })
}

type AppI18n = ReturnType<typeof createAppI18n>
type AppComposer = AppI18n['global']

let appI18n: AppI18n | undefined

function appI18nInstance(): AppI18n {
  return (appI18n ??= createAppI18n())
}

export const i18n: AppI18n = {
  get mode() {
    return appI18nInstance().mode
  },
  get global() {
    return appI18nInstance().global
  },
  install: (app, ...options) => appI18nInstance().install(app, ...options),
  dispose: () => appI18nInstance().dispose(),
}

export function syncDocumentLanguage(
  root = document.documentElement,
): WatchStopHandle {
  return watchEffect(() => {
    root.lang = i18n.global.locale.value
  })
}

export const t: AppComposer['t'] = (...args: unknown[]): string =>
  Reflect.apply(i18n.global.t, undefined, args)
export const te: AppComposer['te'] = (key, locale) =>
  i18n.global.te(key, locale ?? i18n.global.locale.value)
export const d: AppComposer['d'] = (...args: unknown[]): string =>
  Reflect.apply(i18n.global.d, undefined, args)
const tm: AppComposer['tm'] = (key) => i18n.global.tm(key)

function rawTranslationOrFallback(key: string, fallbackMessage: string) {
  const message = tm(key)
  return typeof message === 'string' ? message : fallbackMessage
}

export function st(key: string, fallbackMessage: string) {
  if (!te(key)) return fallbackMessage

  try {
    return t(key)
  } catch (error) {
    if (!(error instanceof SyntaxError)) throw error
    return rawTranslationOrFallback(key, fallbackMessage)
  }
}

export function stRaw(key: string, fallbackMessage: string) {
  if (!te(key)) return fallbackMessage

  return rawTranslationOrFallback(key, fallbackMessage)
}
