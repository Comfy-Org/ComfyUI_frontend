/// <reference types="vite/client" />
import { describe, it } from 'vitest'

import { runPack } from './matrix_runner'

const PACK = '__MATRIX_PACK__'
const SAFE = '__MATRIX_SAFE__'
const ENTRIES: string[] = ['__MATRIX_ENTRIES__']
const loaders = import.meta.glob('./packs/__MATRIX_PACK_DIR__/**/*.{js,mjs}')

describe('matrix ' + PACK, () => {
  it('runs the op battery', async () => {
    await runPack(PACK, loaders, ENTRIES, SAFE)
  }, 300_000)
})
