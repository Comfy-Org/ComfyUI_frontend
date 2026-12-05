import { expect } from '@playwright/test'
import type { Locator, Page } from '@playwright/test'

import type { FrameMessage } from '@/platform/workspace/platformFrame/platformFrameMessages'

export const PLATFORM_ORIGIN = 'https://platform.e2e.test'
export const HANDOFF_NONCE = /^[A-Za-z0-9_-]{16,64}$/

const BUILDS_PAGE = /^https:\/\/platform\.e2e\.test\/profile\/builds\?/
const EMBED_PATH = '/embed/custom-deployment'
const STUB_READY = 'platform-embed-stub'
const EDITOR_MESSAGE = 'editor-message'

const SIGNED_OUT_READY = {
  type: 'ready',
  signedIn: false
} satisfies FrameMessage

const EMBED_DOCUMENT = `<!doctype html>
<meta charset="utf-8">
<title>Platform embed stub</title>
<body>
<script>
  const editor = new URLSearchParams(location.search).get('parent')
  addEventListener('message', (event) => {
    if (event.source !== parent || event.origin !== editor) return
    const seen = document.createElement('output')
    seen.dataset.testid = '${EDITOR_MESSAGE}'
    seen.textContent = JSON.stringify(event.data)
    document.body.append(seen)
  })
  parent.postMessage(${JSON.stringify(SIGNED_OUT_READY)}, editor)
  document.body.dataset.testid = '${STUB_READY}'
</script>
</body>`

export class PlatformFrameDialog {
  public readonly dialog: Locator
  public readonly frame: Locator
  public readonly closeButton: Locator
  public readonly loads: URL[] = []
  private readonly stub: Locator
  private readonly editorMessageLog: Locator

  constructor(
    private readonly page: Page,
    private readonly editorOrigin: string,
    public readonly workspaceId: string
  ) {
    this.dialog = page.getByTestId('platform-frame-host')
    this.frame = page.getByTestId('platform-frame')
    this.closeButton = this.dialog.getByRole('button', {
      name: 'Close',
      exact: true
    })
    this.stub = this.frame.contentFrame().getByTestId(STUB_READY)
    this.editorMessageLog = this.stub.getByTestId(EDITOR_MESSAGE)
  }

  async stubEmbedPage(): Promise<void> {
    await this.page.context().route(`${PLATFORM_ORIGIN}/**`, (route) => {
      const url = new URL(route.request().url())
      if (url.pathname !== EMBED_PATH)
        return route.fulfill({
          contentType: 'text/html',
          body: '<!doctype html>'
        })
      this.loads.push(url)
      return route.fulfill({ contentType: 'text/html', body: EMBED_DOCUMENT })
    })
  }

  async post(message: FrameMessage): Promise<void> {
    await this.stub.evaluate((_stub, frameMessage) => {
      const editor = new URLSearchParams(window.location.search).get('parent')
      if (!editor) throw new Error('The stub page was loaded without ?parent=')
      window.parent.postMessage(frameMessage, editor)
    }, message)
  }

  async expectOpenedAt(query: Record<string, string>): Promise<void> {
    await expect
      .poll(() => Object.fromEntries(this.loads.at(-1)?.searchParams ?? []))
      .toEqual({
        ...query,
        workspace: this.workspaceId,
        parent: this.editorOrigin
      })
  }

  async expectWorkflowHandedOver(
    filename: string,
    nodeTypes: readonly string[]
  ): Promise<void> {
    await expect
      .poll(() => this.editorMessages())
      .toEqual([
        { type: 'sign-in-token', token: expect.any(String) },
        {
          type: 'workflow',
          nonce: expect.stringMatching(HANDOFF_NONCE),
          filename,
          workflow: expect.objectContaining({
            nodes: expect.arrayContaining(
              nodeTypes.map((type) => expect.objectContaining({ type }))
            )
          })
        }
      ])
  }

  async expectLinksToBuilds(link: Locator): Promise<void> {
    await expect(link).toHaveAttribute('target', '_blank')
    await expect(link).toHaveAttribute('href', BUILDS_PAGE)
  }

  async openedTab(open: () => Promise<void>): Promise<URL> {
    const opened = this.page.context().waitForEvent('page')
    await open()
    const tab = await opened
    await tab.waitForURL(`${PLATFORM_ORIGIN}/**`)
    return new URL(tab.url())
  }

  private async editorMessages(): Promise<unknown[]> {
    const seen = await this.editorMessageLog.allTextContents()
    return seen.map((text): unknown => JSON.parse(text))
  }
}
