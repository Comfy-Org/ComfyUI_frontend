import { describe, expect, it } from 'vitest'

import { appSocketPolicy } from '@/scripts/socketPolicy'

describe('appSocketPolicy', () => {
  it.for([
    'assets.seed.paused',
    'assets.seed.resumed',
    'assets.seed.enrich_complete',
    'assets.seed.started',
    'agent_message_delta',
  ])('does not report unlistened %s frames as unknown', (type) => {
    expect(appSocketPolicy.isMirroredFrame(type)).toBe(true)
  })

  it.for(['assets.seeded', 'asset_download', 'my_custom_event'])(
    'still reports unlistened %s frames as unknown',
    (type) => {
      expect(appSocketPolicy.isMirroredFrame(type)).toBe(false)
    },
  )

  it('keeps the Agent status and identity rules', () => {
    expect(appSocketPolicy.statusFeatures).toEqual({ agent_status: 'agent' })
    expect(appSocketPolicy.identityFeatures).toEqual(['agent'])
  })
})
