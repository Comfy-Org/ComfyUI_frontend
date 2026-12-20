import { defineConfig } from '@playwright/test'

import base from './playwright.config'

export default defineConfig(base, {
  use: { channel: 'chrome', video: 'off', trace: 'retain-on-failure' },
})
