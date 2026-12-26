import assert from 'node:assert/strict'
import { once } from 'node:events'
import type { ServerResponse } from 'node:http'
import { createServer } from 'node:http'

import { chromium, firefox } from '@playwright/test'

process.env.PR_NUMBER = '123'
process.env.HEAD_SHA = 'a'.repeat(40)
const { run } = await import('./preview-auth.mts')
const identity = { email: 'preview@example.invalid', password: 'fixture' }
const legacyLogin = `
  <h1>Log in to your account</h1>
  <button onclick="document.querySelector('form').hidden=false">Use email instead</button>`
const login = `
  <h1 data-testid="cloud-login-title">Welcome back</h1>
  <button data-testid="cloud-login-email" onclick="document.querySelector('form').hidden=false">Continue with email</button>`
const form = `
  <form hidden onsubmit="
    event.preventDefault();
    if (this.elements.email.value !== '${identity.email}' || this.elements.password.value !== '${identity.password}') return;
    fetch('/api/auth/session',{method:'POST'}).then(()=>location.reload())">
    <label>Email address<input name="email" autocomplete="email" required type="email"></label>
    <label>Your password<input name="password" autocomplete="current-password" required type="password"></label>
    <button type="submit">Log in</button>
  </form>`
const member = `
  <script>
    const scopedDisabled = location.pathname === '/scoped-disabled'
    window.app={extensionManager:{setting:{get:()=>scopedDisabled
      ? ['/extensions/fixture@v1-11111111111111111111111111111111/']
      : []}}}
  </script>
  <script type="module">
    if (scopedDisabled) import('/extensions/active@v1-33333333333333333333333333333333/main.js')
    else import('/extensions/fixture/main.js').catch(() => import('/extensions/fixture/main.js?retry=1'))
  </script>
  <div hidden data-testid="app-loading-overlay"></div>
  <button data-testid="current-user-button" onclick="this.nextElementSibling.hidden=false">Profile</button>
  <div hidden data-testid="current-user-popover">
    <span>${identity.email}</span>
    <button data-testid="logout-menu-item" onclick="fetch('/api/auth/session',{method:'DELETE'}).then(()=>location.reload())">Sign out</button>
  </div>`

const events: string[] = []
let revoked = false
function sessionStatus(cookie: string | undefined) {
  if (cookie !== '__Host-comfy_session=fixture') return 'no_session'
  return revoked ? 'session_revoked' : 'authenticated'
}

const server = createServer((req, res) => {
  const status = sessionStatus(req.headers.cookie)
  if (req.url === '/api/extensions') {
    res.setHeader('Content-Type', 'application/json')
    res.end(
      JSON.stringify(
        req.headers.referer?.includes('/extension-failure')
          ? []
          : req.headers.referer?.includes('/scoped-disabled')
            ? [
                '/extensions/fixture@v1-22222222222222222222222222222222/main.js',
                '/extensions/active@v1-33333333333333333333333333333333/main.js',
              ]
            : ['/extensions/fixture/main.js'],
      ),
    )
    return
  }
  if (req.url === '/extensions/fixture/main.js') {
    res.writeHead(200, {
      'Content-Type': 'text/javascript',
      'Content-Length': '100',
    })
    res.end('export {}')
    return
  }
  if (req.url === '/extensions/fixture/main.js?retry=1') {
    res.setHeader('Content-Type', 'text/javascript')
    res.end('window.fixtureExtensionLoads=(window.fixtureExtensionLoads||0)+1')
    return
  }
  if (
    req.url === '/extensions/active@v1-33333333333333333333333333333333/main.js'
  ) {
    res.setHeader('Content-Type', 'text/javascript')
    res.end('window.activeExtensionLoads=(window.activeExtensionLoads||0)+1')
    return
  }
  if (req.url !== '/api/auth/session') {
    res.writeHead(200, {
      'Content-Type': 'text/html',
      'x-frontend-version': process.env.HEAD_SHA,
    })
    const prompt = req.url === '/legacy' ? legacyLogin : login
    res.end(status === 'authenticated' ? member : prompt + form)
    return
  }
  session(req.method, status, res)
})

function session(
  method: string | undefined,
  status: ReturnType<typeof sessionStatus>,
  res: ServerResponse,
) {
  if (method === 'POST') {
    events.push('create')
    res.setHeader(
      'Set-Cookie',
      '__Host-comfy_session=fixture; Secure; HttpOnly; Path=/',
    )
    res.end('{}')
  } else if (status !== 'authenticated') {
    events.push(status)
    res.writeHead(401).end(JSON.stringify({ code: status }))
  } else if (method === 'DELETE') {
    events.push('logout')
    revoked = true
    res.end('{}')
  } else {
    events.push('authenticated')
    res.end(JSON.stringify({ user: { email: identity.email } }))
  }
}

server.listen(0, '127.0.0.1')
try {
  await once(server, 'listening')
  const address = server.address()
  assert(address && typeof address !== 'string')
  const origin = 'http://localhost:' + address.port
  for (const browserType of [chromium, firefox]) {
    const browser = await browserType.launch()
    try {
      for (const path of ['/legacy', '/', '/scoped-disabled']) {
        revoked = false
        events.length = 0
        await run(browser, { origin, cloud: origin, path }, identity)
        assert.deepEqual(events, [
          'no_session',
          'create',
          'authenticated',
          'logout',
          'session_revoked',
        ])
      }
      revoked = false
      events.length = 0
      await assert.rejects(
        run(
          browser,
          { origin, cloud: origin, path: '/extension-failure' },
          identity,
        ),
        /no enabled custom extensions/,
      )
      assert.deepEqual(events, [
        'no_session',
        'create',
        'authenticated',
        'logout',
        'session_revoked',
      ])
    } finally {
      await browser.close()
    }
  }
} finally {
  server.close()
}
