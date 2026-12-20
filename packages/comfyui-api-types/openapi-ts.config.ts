import { defineConfig } from '@hey-api/openapi-ts'

export default defineConfig({
  input: './openapi.yaml',
  output: {
    path: './src/generated',
    clean: true,
  },
  parser: {
    filters: {
      operations: {
        include: [
          'POST /api/prompt',
          'GET /api/experiment/models/{folder}',
          'GET /api/features',
        ],
      },
    },
  },
  plugins: [
    '@hey-api/typescript',
    { name: 'zod', compatibilityVersion: 4, responses: true },
  ],
})
