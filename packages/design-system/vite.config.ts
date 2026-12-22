import { globSync } from 'node:fs'
import { dirname, relative, resolve } from 'node:path'

import vue from '@vitejs/plugin-vue'
import { defineConfig, normalizePath } from 'vite'
import dts from 'vite-plugin-dts'

import manifest from './package.json'

const sharedTypeOutput = resolve('shared-frontend-utils/src')
const bundledTypeDir = resolve('dist/shared-types')

export default defineConfig({
  plugins: [
    vue(),
    dts({
      tsconfigPath: 'tsconfig.build.json',
      entryRoot: 'src/components',
      compilerOptions: {
        rootDir: resolve('..'),
        paths: {
          '@comfyorg/shared-frontend-utils/geometry': [
            resolve('../shared-frontend-utils/src/geometry.ts'),
          ],
          '@comfyorg/shared-frontend-utils/imageViewport': [
            resolve('../shared-frontend-utils/src/imageViewport.ts'),
          ],
        },
      },
      pathsToAliases: false,
      beforeWriteFile(filePath, content) {
        if (
          normalizePath(filePath).startsWith(
            `${normalizePath(sharedTypeOutput)}/`,
          )
        ) {
          return {
            filePath: resolve(
              bundledTypeDir,
              relative(sharedTypeOutput, filePath),
            ),
          }
        }
        return {
          content: content.replace(
            /(['"])@comfyorg\/shared-frontend-utils\/(geometry|imageViewport)\1/g,
            (_, quote: string, module: string) => {
              const path = normalizePath(
                relative(dirname(filePath), resolve(bundledTypeDir, module)),
              )
              return `${quote}${path.startsWith('.') ? path : `./${path}`}${quote}`
            },
          ),
        }
      },
    }),
  ],
  build: {
    lib: {
      entry: Object.fromEntries(
        [
          ...globSync('src/components/**/*.vue'),
          ...Object.entries(manifest.exports)
            .filter(([key]) => key.startsWith('./lib/'))
            .map(([, target]) => target),
        ].map((file) => [
          relative('src/components', file).replace(/\.ts$/, ''),
          file,
        ]),
      ),
      cssFileName: 'components',
      formats: ['es'],
    },
    minify: false,
    rolldownOptions: {
      external:
        /^(vue|cva|reka-ui|@vueuse\/(core|integrations)|chart\.js|clsx|dompurify|es-toolkit|fuse\.js|tailwind-merge)(\/|$)/,
      output: {
        entryFileNames: '[name].js',
        chunkFileNames: 'shared/[name]-[hash].js',
      },
    },
  },
})
