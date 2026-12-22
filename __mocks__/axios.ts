import type realAxios from 'axios'
import { vi } from 'vitest'

const axios: Pick<typeof realAxios, 'get' | 'patch'> = {
  get: vi.fn(),
  patch: vi.fn(),
}

export default axios
