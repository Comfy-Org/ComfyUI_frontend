import { fileURLToPath } from 'node:url'

import { definePublishedPackageConfig } from '@comfyorg/published-package-build'
import vue from '@vitejs/plugin-vue'
import { defineConfig } from 'vite'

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
