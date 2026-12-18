import type { Plugin } from 'vite'

import {
  V4_MIGRATION,
  VERSION_NAMES
} from '../../src/platform/nodeApi/versionNames'

const SERVED_PATH = /^\/comfy\/api\/([^/]+)\.js$/
const MODULE_ID = '\0comfy-node-api:'
const NAMES: readonly string[] = [...VERSION_NAMES, V4_MIGRATION]

function servedSource(name: string): string {
  return [
    "const load = globalThis[Symbol.for('comfyui.nodeApi')]",
    `export const ${name === V4_MIGRATION ? V4_MIGRATION : 'comfy'} = await load(${JSON.stringify(name)})`,
    ''
  ].join('\n')
}

/** Serves `/comfy/api/<name>.js` for each node API version in development, and emits each there, outside the app bundle, in a build. */
export function publishedNodeApiPlugin(): Plugin[] {
  return [
    {
      name: 'comfy-published-node-api:serve',
      apply: 'serve',
      enforce: 'pre',
      resolveId(id) {
        const name = SERVED_PATH.exec(id)?.[1]
        return name && NAMES.includes(name) ? `${MODULE_ID}${name}` : null
      },
      load(id) {
        return id.startsWith(MODULE_ID)
          ? servedSource(id.slice(MODULE_ID.length))
          : null
      }
    },
    {
      name: 'comfy-published-node-api:build',
      apply: 'build',
      generateBundle() {
        for (const name of NAMES) {
          this.emitFile({
            type: 'asset',
            fileName: `comfy/api/${name}.js`,
            source: servedSource(name)
          })
        }
      }
    }
  ]
}
