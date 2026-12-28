import { describe, expect, it } from 'vitest'

import { readHandoffArrival } from '@/handoff/handoffArrival'

describe('readHandoffArrival', () => {
  it('keeps the campaign tags and the journey id, and says the tab came through the handoff', () => {
    expect(
      readHandoffArrival(
        '?intent=checkout&plan=pro&utm_source=comfyui&utm_content=add_credits&correlation_id=journey-1',
      ),
    ).toEqual({
      entry_path: '/handoff',
      utm_source: 'comfyui',
      utm_content: 'add_credits',
      correlation_id: 'journey-1',
    })
  })

  it.for([
    'token=one-time',
    'gclid=click',
    'entry_path=forged',
    'correlation_id=not%20an%20id',
    'utm_source=ada%40example.com',
    'utm_source=https%3A%2F%2Fevil.test%2F%3Ftoken%3Dx',
    'utm_source=',
  ])('drops ?%s', (query) => {
    expect(readHandoffArrival(`?${query}`)).toEqual({ entry_path: '/handoff' })
  })
})
