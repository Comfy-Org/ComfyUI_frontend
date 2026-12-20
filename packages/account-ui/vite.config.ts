import vue from '@vitejs/plugin-vue'
import { fileURLToPath } from 'node:url'
import { defineConfig } from 'vite'

import { definePublishedPackageConfig } from '@comfyorg/published-package-build'

const EXTERNAL = [
  /^vue$/,
  /^@vueuse\//,
  /^@comfyorg\/(?!design-system\/|tailwind-utils$)/,
  /^@stripe\//,
  /^reka-ui$/,
]

export default defineConfig(
  definePublishedPackageConfig({
    packageDir: fileURLToPath(new URL('.', import.meta.url)),
    external: EXTERNAL,
    plugins: [vue()],
    cleanVueFileName: true,
  }),
)
