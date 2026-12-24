/* oxlint-disable comfy/no-direct-web-storage */
import { fakeServer } from './fakeServer'
import { keepDrawing } from './keepDrawing'

for (const storage of [localStorage, sessionStorage])
  for (const key of Object.keys(storage))
    if (!key.startsWith('des1417.')) storage.removeItem(key)
localStorage.setItem('ff:agent_highlight_enabled', 'true')
localStorage.setItem('ff:billing_new_ux_enabled', 'true')
window.name = ''

fakeServer.reset(localStorage.getItem('des1417.theme') ?? 'dark')
fakeServer.install()
keepDrawing()

const { api } = await import('@/scripts/api')
const realApiURL = api.apiURL.bind(api)
api.apiURL = (route) => fakeServer.imageFor(route) ?? realApiURL(route)

await import('@/main')
const { startBridge } = await import('./startBridge')
await startBridge()
