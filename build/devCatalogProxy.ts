import type { ProxyOptions } from 'vite'

const CATALOG_URL_VAR = 'DEV_SERVER_CATALOG_URL'
const SHARE_IDS_VAR = 'DEV_SERVER_CATALOG_SHARE_IDS'
const CATALOG_PATH = '/api/v1/catalog'
const SHARE_LOOKUP = /^(\/api\/v1\/catalog\/legacy\/hub\/)([^/?#]+)(.*)$/
const FORWARDED_CREDENTIALS = ['cookie', 'authorization']

export function catalogShareIds(
  value: string | undefined
): ReadonlyMap<string, string> {
  const shareIds = new Map<string, string>()
  for (const pair of (value ?? '').split(',')) {
    const [local, catalog, ...rest] = pair.split('=').map((id) => id.trim())
    if (local && catalog && rest.length === 0) shareIds.set(local, catalog)
  }
  return shareIds
}

export function catalogShareRewrite(
  shareIds: ReadonlyMap<string, string>
): (path: string) => string {
  return (path) => {
    const lookup = SHARE_LOOKUP.exec(path)
    if (!lookup) return path
    const [, prefix, shareId, rest] = lookup
    const catalogId = shareIds.get(shareId)
    return catalogId ? `${prefix}${encodeURIComponent(catalogId)}${rest}` : path
  }
}

export function devCatalogProxy(
  env: Record<string, string | undefined>
): Record<string, ProxyOptions> {
  const target = env[CATALOG_URL_VAR]
  if (!target) return {}
  return {
    [CATALOG_PATH]: {
      target,
      changeOrigin: true,
      rewrite: catalogShareRewrite(catalogShareIds(env[SHARE_IDS_VAR])),
      configure: (proxy) => {
        proxy.on('proxyReq', (proxyReq) => {
          for (const header of FORWARDED_CREDENTIALS)
            proxyReq.removeHeader(header)
        })
      }
    }
  }
}
