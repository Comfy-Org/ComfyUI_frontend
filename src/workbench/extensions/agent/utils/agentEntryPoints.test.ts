import { describe, expect, it } from 'vitest'

import { i18n } from '@/i18n'
import { AGENT_ENTRY_POINTS } from '@/platform/workflowErrors/agentEntryPoint'

import { ENTRY_POINTS } from './agentEntryPoints'

describe('ENTRY_POINTS', () => {
  it.for(AGENT_ENTRY_POINTS)('has an English ask for %s', (entryPoint) => {
    expect(i18n.global.te(ENTRY_POINTS[entryPoint].askKey, 'en')).toBe(true)
  })
})
