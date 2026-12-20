import { mergeTests } from '@playwright/test'

import {
  comfyExpect as expect,
  comfyPageFixture,
} from '@e2e/fixtures/ComfyPage'
import { makeTemplate } from '@e2e/fixtures/data/templateFixtures'
import { withTemplates } from '@e2e/fixtures/helpers/TemplateHelper'
import { templateApiFixture } from '@e2e/fixtures/templateApiFixture'

const test = mergeTests(comfyPageFixture, templateApiFixture)

const TEMPLATE = 'lora-moved-into-subfolder'
const TEMPLATE_TITLE = 'LoRA Moved Into Subfolder'

test.describe(
  'Template models the replacement setting will swap in',
  { tag: ['@workflow', '@ui'] },
  () => {
    test.use({
      initialSettings: {
        'Comfy.ErrorSystem.AutoReplaceMissingModels': 'Exact name',
        'Comfy.RightSidePanel.ShowErrorsTab': true,
      },
    })

    test.beforeEach(async ({ templateApi }) => {
      templateApi.configure(
        withTemplates([
          makeTemplate({ name: TEMPLATE, title: TEMPLATE_TITLE }),
        ]),
      )
      await templateApi.mock()
      await templateApi.mockWorkflow(
        TEMPLATE,
        'browser_tests/assets/missing/lora_moved_into_subfolder.json',
      )
    })

    test('shows which installed LoRA a template will use, then uses it', async ({
      comfyPage,
      templateApi,
    }) => {
      const detail = comfyPage.templates.detail(TEMPLATE_TITLE)

      await test.step('Open a template that names a LoRA without its subfolder', async () => {
        await templateApi.load(TEMPLATE)

        await expect(
          detail.getByText('Will use native-lora-e2e/A.safetensors'),
        ).toBeVisible()
        await expect(
          detail.getByText('absent_lora.safetensors', { exact: true }),
        ).toBeVisible()
      })

      await test.step('Open it without downloading', async () => {
        await detail
          .getByRole('button', { name: 'Just open', exact: true })
          .click()

        await expect(detail).toBeHidden()
        await expect(
          comfyPage.toast.withText(
            'A.safetensors → native-lora-e2e/A.safetensors',
          ),
        ).toBeVisible()
        const widget = await (
          await comfyPage.nodeOps.getNodeRefById(1)
        ).getWidgetByName('lora_name')
        await expect
          .poll(() => widget.getValue())
          .toBe('native-lora-e2e/A.safetensors')
      })
    })
  },
)
