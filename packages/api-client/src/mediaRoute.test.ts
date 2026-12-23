import { describe, expect, it } from 'vitest'

import { isMediaRoute } from './mediaRoute'

describe('isMediaRoute', () => {
  it.for([
    '/api/view?filename=a.png',
    '/view',
    '/api/assets/abc/content',
    '/api/assets/abc/content#t=10',
    '/api/assets/abc/content?x=1#t=10',
  ])('matches %s', (route) => {
    expect(isMediaRoute(route)).toBe(true)
  })

  it.for(['/api/queue', '/api/assets/abc', '/api/assets/abc/content/more'])(
    'does not match %s',
    (route) => {
      expect(isMediaRoute(route)).toBe(false)
    },
  )
})
