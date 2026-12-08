export const NODES2_ACCEPTANCE_SETTINGS = {
  'Comfy.ColorPalette': 'classic',
  'Radiance.Welcome.ShowAtStartup': false,
  ...(process.env.NODES2_ACCEPTANCE_COMPAT_PACK && {
    'Comfy.RightSidePanel.ShowErrorsTab': true
  })
}
