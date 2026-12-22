import { fileURLToPath } from 'node:url'

import { definePublishedPackageConfig } from '@comfyorg/published-package-build'
import { defineConfig } from 'vite'

export default defineConfig(
  definePublishedPackageConfig({
    packageDir: fileURLToPath(new URL('.', import.meta.url)),
    external: [/^@comfyorg\/ingest-types(\/|$)/, /^firebase\//, /^zod$/],
  }),
)
