export const NODES2_ACCEPTANCE_SETTINGS = {
  'Comfy.ColorPalette': 'classic',
  'Radiance.Welcome.ShowAtStartup': false,
  'pysssss.ImageFeed.SaveNodeOnly': true,
  ...(process.env.NODES2_ACCEPTANCE_COMPAT_PACK && {
    'Comfy.RightSidePanel.ShowErrorsTab': true,
  }),
}
