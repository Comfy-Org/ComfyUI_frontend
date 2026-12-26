import { waitForCloudApp } from '@e2e/fixtures/cloudAppFixture'
import { agentTest as test } from '@e2e/tests/agent/agentPanelMocks'
import { expect } from '@playwright/test'

const PROMPT = 'Turn my selfie into a watercolor portrait'

test.describe('Agent prompt deep link', { tag: ['@cloud', '@ui'] }, () => {
  test('opens the agent with the linked words ready to send, sends nothing, and drops the param', async ({
    acceptedTurns,
    agentPanel,
    comfyPage,
    page,
  }, testInfo) => {
    const link = new URL('/', comfyPage.url)
    link.searchParams.set('agent_prompt', PROMPT)
    link.searchParams.set('keep', '1')

    await comfyPage.goto({ url: link.href })
    await waitForCloudApp(page)

    await expect(agentPanel.root).toBeVisible()
    await expect(agentPanel.composer).toHaveText(PROMPT)
    await expect
      .poll(() => new URL(page.url()).searchParams.has('agent_prompt'))
      .toBe(false)
    expect(new URL(page.url()).searchParams.get('keep')).toBe('1')
    expect(acceptedTurns).toEqual([])
    await testInfo.attach('agent-prompt-deep-link', {
      body: await agentPanel.root.screenshot({
        path: testInfo.outputPath('agent-prompt-deep-link.png'),
      }),
      contentType: 'image/png',
    })
  })
})
