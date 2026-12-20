export const E2E_PORT = 4174
export const E2E_ORIGIN = `http://localhost:${E2E_PORT}`

export const CLOUD_ORIGIN = 'https://testcloud.comfy.org'

export const PLATFORM_ORIGIN = 'https://testplatform.comfy.org'

export const E2E_VITE_ENV = {
  VITE_BILLING_ENV: 'test',
  VITE_STRIPE_PUBLISHABLE_KEY: 'pk_e2e_fake_key_not_real',
} as const

export const E2E_FIREBASE_CONFIG = {
  apiKey: 'e2e-api-key',
  authDomain: 'e2e.firebaseapp.com',
  projectId: 'e2e',
  appId: '1:1:web:e2e',
} as const

export const E2E_USER = {
  uid: 'uid_e2e',
  email: 'billing-e2e@test.comfy.org',
  password: 'correct-horse-battery-staple',
  workspaceId: 'ws_e2e',
} as const

export const PORTAL_URL = 'https://billing-portal.test/session/e2e'
