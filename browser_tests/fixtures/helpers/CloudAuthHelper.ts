import type { Page } from '@playwright/test'

export const CLOUD_SELF_EMAIL = 'e2e@test.comfy.org'

export interface LiveAuthErrorCase {
  readonly code: number
  readonly message: string
}

export class CloudAuthHelper {
  private readonly appUrl: string

  constructor(private readonly page: Page) {
    this.appUrl = process.env.PLAYWRIGHT_TEST_URL || 'http://localhost:8188'
  }

  private async mockLocalBillingWebFlagRead(): Promise<void> {
    const appOrigin = new URL(this.appUrl).origin
    await this.page.route(
      (url) => url.pathname === '/api/features' && url.origin !== appOrigin,
      (route) => route.fulfill({ json: { local_billing_web: false } }),
    )
  }

  async mockAuth(): Promise<void> {
    await this.seedFirebaseIndexedDB()
    await this.mockFirebaseEndpoints()
  }

  private async seedFirebaseIndexedDB(): Promise<void> {
    const lightweightSameOriginPage = `${this.appUrl}/api/users`
    await this.page.goto(lightweightSameOriginPage)

    await this.page.evaluate((selfEmail) => {
      const MOCK_USER_DATA = {
        uid: 'test-user-e2e',
        email: selfEmail,
        displayName: 'E2E Test User',
        emailVerified: true,
        isAnonymous: false,
        providerData: [
          {
            providerId: 'google.com',
            uid: 'test-user-e2e',
            displayName: 'E2E Test User',
            email: selfEmail,
            phoneNumber: null,
            photoURL: null,
          },
        ],
        stsTokenManager: {
          refreshToken: 'mock-refresh-token',
          accessToken: 'mock-firebase-id-token',
          expirationTime: Date.now() + 60 * 60 * 1000,
        },
        apiKey: 'AIzaSyDa_YMeyzV0SkVe92vBZ1tVikWBmOU5KVE',
        appName: '[DEFAULT]',
      }

      const DB_NAME = 'firebaseLocalStorageDb'
      const STORE_NAME = 'firebaseLocalStorage'
      const KEY = `firebase:authUser:${MOCK_USER_DATA.apiKey}:${MOCK_USER_DATA.appName}`

      return new Promise<void>((resolve, reject) => {
        const request = indexedDB.open(DB_NAME)
        request.onerror = () => reject(request.error)
        request.onupgradeneeded = () => {
          const db = request.result
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.createObjectStore(STORE_NAME)
          }
        }
        request.onsuccess = () => {
          const db = request.result
          if (!db.objectStoreNames.contains(STORE_NAME)) {
            db.close()
            const upgradeReq = indexedDB.open(DB_NAME, db.version + 1)
            upgradeReq.onerror = () => reject(upgradeReq.error)
            upgradeReq.onupgradeneeded = () => {
              const upgradedDb = upgradeReq.result
              if (!upgradedDb.objectStoreNames.contains(STORE_NAME)) {
                upgradedDb.createObjectStore(STORE_NAME)
              }
            }
            upgradeReq.onsuccess = () => {
              const upgradedDb = upgradeReq.result
              const tx = upgradedDb.transaction(STORE_NAME, 'readwrite')
              tx.objectStore(STORE_NAME).put(
                { fpiVersion: '1', value: MOCK_USER_DATA },
                KEY,
              )
              tx.oncomplete = () => {
                upgradedDb.close()
                resolve()
              }
              tx.onerror = () => reject(tx.error)
            }
            return
          }
          const tx = db.transaction(STORE_NAME, 'readwrite')
          tx.objectStore(STORE_NAME).put(
            { fpiVersion: '1', value: MOCK_USER_DATA },
            KEY,
          )
          tx.oncomplete = () => {
            db.close()
            resolve()
          }
          tx.onerror = () => reject(tx.error)
        }
      })
    }, CLOUD_SELF_EMAIL)
  }

  async mockFirebaseEndpoints(email = CLOUD_SELF_EMAIL): Promise<void> {
    await this.mockLocalBillingWebFlagRead()
    await this.page.route('**/securetoken.googleapis.com/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: 'mock-access-token',
          expires_in: '3600',
          token_type: 'Bearer',
          refresh_token: 'mock-refresh-token',
          id_token: 'mock-firebase-id-token',
          user_id: 'test-user-e2e',
          project_id: 'dreamboothy-dev',
        }),
      }),
    )

    await this.page.route('**/identitytoolkit.googleapis.com/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          kind: 'identitytoolkit#GetAccountInfoResponse',
          users: [
            {
              localId: 'test-user-e2e',
              email,
              displayName: 'E2E Test User',
              emailVerified: true,
              validSince: '0',
              lastLoginAt: String(Date.now()),
              createdAt: String(Date.now()),
              lastRefreshAt: new Date().toISOString(),
            },
          ],
        }),
      }),
    )

    await this.page.route('**/__/auth/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'text/html',
        body: '<html><body></body></html>',
      }),
    )
  }

  async mockLiveEmailSignIn(
    email = CLOUD_SELF_EMAIL,
    displayName = 'E2E Test User',
  ): Promise<void> {
    await this.mockLocalBillingWebFlagRead()
    const uid = 'test-user-e2e'
    await this.page.route(
      '**/identitytoolkit.googleapis.com/**',
      async (route) => {
        const url = route.request().url()

        if (url.includes('accounts:signInWithPassword')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              kind: 'identitytoolkit#VerifyPasswordResponse',
              localId: uid,
              email,
              displayName,
              idToken: 'mock-firebase-id-token',
              registered: true,
              refreshToken: 'mock-refresh-token',
              expiresIn: '3600',
            }),
          })
          return
        }

        if (url.includes('accounts:lookup')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              kind: 'identitytoolkit#GetAccountInfoResponse',
              users: [
                {
                  localId: uid,
                  email,
                  displayName,
                  emailVerified: true,
                  validSince: '0',
                  lastLoginAt: String(Date.now()),
                  createdAt: String(Date.now()),
                },
              ],
            }),
          })
          return
        }

        await route.fallback()
      },
    )

    await this.page.route('**/securetoken.googleapis.com/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: 'mock-firebase-id-token',
          expires_in: '3600',
          token_type: 'Bearer',
          refresh_token: 'mock-refresh-token',
          id_token: 'mock-firebase-id-token',
          user_id: uid,
          project_id: 'dreamboothy-dev',
        }),
      }),
    )
  }

  async mockLiveEmailSignInFailure({
    code,
    message,
  }: LiveAuthErrorCase): Promise<void> {
    await this.page.route(
      '**/identitytoolkit.googleapis.com/**',
      async (route) => {
        const url = route.request().url()
        if (!url.includes('accounts:signInWithPassword')) {
          return route.fallback()
        }
        await route.fulfill({
          status: code,
          contentType: 'application/json',
          body: JSON.stringify({
            error: { code, message, errors: [{ message, reason: 'invalid' }] },
          }),
        })
      },
    )
  }

  async mockLiveEmailSignInTransportFailure(): Promise<void> {
    await this.page.route(
      '**/identitytoolkit.googleapis.com/**',
      async (route) => {
        const url = route.request().url()
        if (!url.includes('accounts:signInWithPassword')) {
          return route.fallback()
        }
        await route.abort('failed')
      },
    )
  }

  async mockLiveEmailSignUpFailure({
    code,
    message,
  }: LiveAuthErrorCase): Promise<void> {
    await this.page.route(
      '**/identitytoolkit.googleapis.com/**',
      async (route) => {
        const url = route.request().url()
        if (!url.includes('accounts:signUp')) {
          return route.fallback()
        }
        await route.fulfill({
          status: code,
          contentType: 'application/json',
          body: JSON.stringify({
            error: { code, message, errors: [{ message, reason: 'invalid' }] },
          }),
        })
      },
    )
  }

  async mockLiveEmailSignUp(
    email = CLOUD_SELF_EMAIL,
    displayName = 'E2E Test User',
  ): Promise<void> {
    await this.mockLocalBillingWebFlagRead()
    const uid = 'test-user-e2e-new'
    await this.page.route(
      '**/identitytoolkit.googleapis.com/**',
      async (route) => {
        const url = route.request().url()

        if (url.includes('accounts:signUp')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              kind: 'identitytoolkit#SignupNewUserResponse',
              localId: uid,
              email,
              idToken: 'mock-firebase-id-token-new',
              refreshToken: 'mock-refresh-token-new',
              expiresIn: '3600',
            }),
          })
          return
        }

        if (url.includes('accounts:lookup')) {
          await route.fulfill({
            status: 200,
            contentType: 'application/json',
            body: JSON.stringify({
              kind: 'identitytoolkit#GetAccountInfoResponse',
              users: [
                {
                  localId: uid,
                  email,
                  displayName,
                  emailVerified: false,
                  validSince: '0',
                  lastLoginAt: String(Date.now()),
                  createdAt: String(Date.now()),
                },
              ],
            }),
          })
          return
        }

        await route.fallback()
      },
    )

    await this.page.route('**/securetoken.googleapis.com/**', (route) =>
      route.fulfill({
        status: 200,
        contentType: 'application/json',
        body: JSON.stringify({
          access_token: 'mock-firebase-id-token-new',
          expires_in: '3600',
          token_type: 'Bearer',
          refresh_token: 'mock-refresh-token-new',
          id_token: 'mock-firebase-id-token-new',
          user_id: uid,
          project_id: 'dreamboothy-dev',
        }),
      }),
    )

    await this.page.route('**/customers', (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      return route.fulfill({
        status: 201,
        contentType: 'application/json',
        body: JSON.stringify({ id: 'test-customer-e2e' }),
      })
    })
  }

  async mockLiveEmailSignUpProvisioningFailure(status = 500): Promise<void> {
    await this.page.route('**/customers', (route) => {
      if (route.request().method() !== 'POST') return route.fallback()
      return route.fulfill({
        status,
        contentType: 'application/json',
        body: JSON.stringify({ message: 'provisioning failed' }),
      })
    })
  }

  async mockLivePasswordReset(): Promise<void> {
    await this.page.route(
      '**/identitytoolkit.googleapis.com/**',
      async (route) => {
        const url = route.request().url()
        if (!url.includes('accounts:sendOobCode')) return route.fallback()
        const body: unknown = route.request().postDataJSON()
        const email =
          typeof body === 'object' &&
          body !== null &&
          'requestType' in body &&
          body.requestType === 'PASSWORD_RESET' &&
          'email' in body &&
          typeof body.email === 'string'
            ? body.email
            : undefined
        if (email === undefined) {
          await route.fulfill({
            status: 400,
            contentType: 'application/json',
            body: JSON.stringify({
              error: {
                message:
                  'expected a PASSWORD_RESET request with a string email',
              },
            }),
          })
          return
        }
        await route.fulfill({
          status: 200,
          contentType: 'application/json',
          body: JSON.stringify({
            kind: 'identitytoolkit#GetOobConfirmationCodeResponse',
            email,
          }),
        })
      },
    )
  }

  async mockLivePasswordResetTransportFailure(): Promise<void> {
    await this.page.route(
      '**/identitytoolkit.googleapis.com/**',
      async (route) => {
        const url = route.request().url()
        if (!url.includes('accounts:sendOobCode')) return route.fallback()
        await route.abort('failed')
      },
    )
  }
}
