import {
  comfyExpect as expect,
  comfyPageFixture as test,
} from '@e2e/fixtures/ComfyPage'

test.beforeEach(async ({ page }) => {
  await page.route('**/fonts/inter-*.woff2', (route) => route.abort())
})

test.describe(
  'Canvas text without the Inter web font',
  { tag: ['@canvas'] },
  () => {
    test.beforeEach(async ({ comfyPage }) => {
      await comfyPage.workflow.loadWorkflow('groups/single_group')
    })

    for (const { item, title } of [
      { item: 'node title', title: 'KSampler' },
      { item: 'group title', title: 'Group' },
    ]) {
      test(`draws the ${item} in the sans-serif fallback`, async ({
        comfyPage,
      }) => {
        const interFaceStatuses = () =>
          comfyPage.page.evaluate(() =>
            [...document.fonts]
              .filter((face) => face.family.replaceAll('"', '') === 'Inter')
              .map((face) => face.status),
          )
        await expect
          .poll(interFaceStatuses, { message: 'Inter failed to load' })
          .toContain('error')
        await expect
          .poll(interFaceStatuses, { message: 'Inter never loaded' })
          .not.toContain('loaded')

        const widths = await comfyPage.page.evaluate((drawnText) => {
          const drawnFonts = new Map<string, string>()
          const { prototype } = CanvasRenderingContext2D
          const fillText = prototype.fillText
          prototype.fillText = function (text, x, y, maxWidth) {
            drawnFonts.set(text, this.font)
            fillText.call(this, text, x, y, maxWidth)
          }
          window.app!.canvas.draw(true, true)
          prototype.fillText = fillText

          const drawnFont = drawnFonts.get(drawnText) ?? ''
          const { style } = document.createElement('span')
          style.font = drawnFont
          const probe = document.createElement('canvas').getContext('2d')!
          const widthIn = (font: string) => {
            probe.font = font
            return probe.measureText(drawnText).width
          }
          return {
            drawnFont,
            drawn: widthIn(drawnFont),
            sansSerif: widthIn(`${style.fontSize} sans-serif`),
            serif: widthIn(`${style.fontSize} serif`),
          }
        }, title)

        expect(widths.drawnFont, `the canvas drew "${title}"`).not.toBe('')
        expect(
          widths.sansSerif,
          'sans-serif and serif fallbacks measure differently',
        ).not.toBe(widths.serif)
        expect(widths.drawn).toBe(widths.sansSerif)
      })
    }
  },
)
