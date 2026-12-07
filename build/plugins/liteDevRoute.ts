import type { Plugin } from 'vite'

const LITE_ROUTE = /^\/lite(?=$|[?#])/

export function litePageUrl(url: string): string {
  return url.replace(LITE_ROUTE, '/lite.html')
}

export function liteDevRoute(): Plugin {
  return {
    name: 'comfy:lite-dev-route',
    apply: 'serve',
    enforce: 'pre',
    configureServer(server) {
      server.middlewares.use((req, _res, next) => {
        if (req.url) req.url = litePageUrl(req.url)
        next()
      })
    }
  }
}
