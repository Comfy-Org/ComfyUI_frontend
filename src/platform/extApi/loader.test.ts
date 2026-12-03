import { describe, expect, it } from 'vitest'

import { extractExtensionActivate, packIdFromScriptPath } from './loader'

describe('extApi loader helpers', () => {
  it.for([
    {
      path: '/extensions/ComfyUI-Lora-Manager/web/index.js',
      expected: 'ComfyUI-Lora-Manager'
    },
    {
      path: '/extensions/rgthree-comfy/entry.js',
      expected: 'rgthree-comfy'
    },
    {
      path: '/custom/other.js',
      expected: '/custom/other.js'
    }
  ])('derives packId from $path', ({ path, expected }) => {
    expect(packIdFromScriptPath(path)).toBe(expected)
  })

  it('prefers named activate export over default export', () => {
    const named = () => {}
    const fallback = () => {}
    expect(
      extractExtensionActivate({ activate: named, default: fallback })
    ).toBe(named)
    expect(extractExtensionActivate({ default: fallback })).toBe(fallback)
    expect(extractExtensionActivate({ foo: 123 })).toBeUndefined()
    expect(extractExtensionActivate(null)).toBeUndefined()
  })
})
