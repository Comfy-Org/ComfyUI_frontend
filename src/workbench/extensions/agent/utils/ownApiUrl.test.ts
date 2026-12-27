import { describe, expect, it } from 'vitest'

import { ownApiUrl } from './ownApiUrl'

describe('ownApiUrl', () => {
  it.for([
    ['absolute view URL', `${location.origin}/api/view?filename=a.png`],
    ['relative view URL', '/api/view?filename=a.png'],
    ['asset content URL', `${location.origin}/api/assets/abc/content`],
  ] as const)('keeps %s', ([, url]) => {
    expect(ownApiUrl(url)).toBe(new URL(url, location.href).toString())
  })

  it.for([
    ['another origin', 'https://evil.example/api/view?filename=a.png'],
    ['same origin outside the API', `${location.origin}/other/view`],
    ['a prefix lookalike', `${location.origin}/apix/view`],
    ['a data URL', 'data:image/png;base64,AAAA'],
    ['a javascript URL', 'javascript:alert(1)'],
    ['an unparseable string', 'http://'],
  ] as const)('drops %s', ([, url]) => {
    expect(ownApiUrl(url)).toBeUndefined()
  })

  it('drops an empty value', () => {
    expect(ownApiUrl(undefined)).toBeUndefined()
  })
})
