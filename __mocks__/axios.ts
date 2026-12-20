import { vi } from 'vitest'
import type realAxios from 'axios'

const axios: Pick<typeof realAxios, 'get' | 'patch'> = {
  get: vi.fn(),
  patch: vi.fn(),
}

export default axios
