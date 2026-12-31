export const PLATFORM_KEYBOARD_PAGE = `<!doctype html>
<button>How builds work</button>
<h1 tabindex="-1">Custom nodes</h1>
<button>Choose models</button>
<script>
  addEventListener('focus', () => requestAnimationFrame(() => {
    if (document.hasFocus() && document.activeElement === document.body)
      document.querySelector('h1').focus()
  }))
  addEventListener('keydown', (event) => {
    if (event.key === 'Escape') parent.postMessage({ type: 'escape' }, '*')
  })
</script>`
