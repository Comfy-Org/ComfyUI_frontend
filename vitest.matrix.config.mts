import { configDefaults, mergeConfig } from 'vitest/config'

import base from './vite.config.mts'

const merged = mergeConfig(base, {
  test: {
    coverage: { enabled: false },
    retry: 0,
  },
})

const PACK_FRAME = '__ecs_matrix__'

merged.test.onUnhandledError = (error: unknown) => {
  const stack =
    error && typeof error === 'object' && 'stack' in error
      ? String((error as { stack?: unknown }).stack ?? '')
      : ''
  if (stack.includes(PACK_FRAME)) return false
  console.error('[matrix] unhandled error outside pack code:', error)
  return true
}

merged.test.projects = undefined
merged.test.include = ['src/__ecs_matrix__/*.matrix.test.ts']
merged.test.exclude = [...configDefaults.exclude]
merged.test.setupFiles = ['./vitest.console.setup.ts', './vitest.setup.ts']
export default merged
