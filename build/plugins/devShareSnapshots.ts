import { readFile } from 'node:fs/promises'
import path from 'node:path'
import type { Plugin } from 'vite'

const SNAPSHOT_PATH = /^\/snapshots\/([0-9a-f]{12})\/(desktop|phone)\.html$/

export function devShareSnapshots(dir: string): Plugin {
  return {
    name: 'comfy:dev-share-snapshots',
    apply: 'serve',
    configureServer(server) {
      server.middlewares.use((req, res, next) => {
        const match = SNAPSHOT_PATH.exec((req.url ?? '').split('?')[0])
        if (!match) return next()
        readFile(path.join(dir, match[1], `${match[2]}.html`)).then(
          (body) => {
            res.setHeader('Content-Type', 'text/html; charset=utf-8')
            res.setHeader('Cache-Control', 'no-cache')
            res.end(body)
          },
          () => {
            res.statusCode = 404
            res.end()
          }
        )
      })
    }
  }
}
