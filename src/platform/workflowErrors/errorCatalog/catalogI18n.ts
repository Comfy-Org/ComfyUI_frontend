import { t, te } from '@/i18n'

export interface ErrorResolveContext {
  isCloud?: boolean
  nodeDisplayName?: string
}

export type CatalogParams = Record<string, string | number>

export function translateCatalogMessage(
  key: string,
  fallback: string,
  params?: CatalogParams,
): string {
  if (te(key))
    return params ? t(key, params, { escapeParameter: false }) : t(key)
  if (!params) return fallback

  return fallback.replace(/\{(\w+)\}/g, (match, paramName) => {
    const value: unknown = params[paramName]
    return value === undefined ? match : String(value)
  })
}

export function translateOptionalCatalogMessage(
  key: string,
  fallback?: string,
  params?: CatalogParams,
): string | undefined {
  if (te(key))
    return params ? t(key, params, { escapeParameter: false }) : t(key)
  return fallback?.trim() ? fallback : undefined
}

export function normalizeNodeName(nodeDisplayName: string | undefined): string {
  return (
    nodeDisplayName?.trim() ||
    translateCatalogMessage('errorCatalog.fallbacks.nodeName', 'This node')
  )
}
