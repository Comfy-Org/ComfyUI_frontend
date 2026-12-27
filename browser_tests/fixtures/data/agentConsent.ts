import type { GlobalSetting } from '@comfyorg/ingest-types'

import { AGENT_CONSENT_SETTING_ID } from '@/platform/settings/constants/agent'

export const ACCEPTED_AGENT_CONSENT: GlobalSetting = {
  key: AGENT_CONSENT_SETTING_ID,
  value: true,
  updated_at: '2026-09-09T00:00:00Z',
}
