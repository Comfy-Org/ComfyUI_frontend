const PROTO_NAME = 'des-1417'
export const COMFY_FRAME_ID = 'des-1417-comfyui'

/** Set at build time for the page that anyone with the link can open. */
export const IS_PUBLIC_PROTOTYPE =
  import.meta.env.VITE_DES_1417_PROTOTYPE === 'true'
const IS_AVAILABLE = import.meta.env.DEV || IS_PUBLIC_PROTOTYPE

/** The page the person opens: mock assistant chat with ComfyUI in a frame. */
export function isPrototypeShell(): boolean {
  if (IS_PUBLIC_PROTOTYPE) return !isPrototypeFrame()
  return (
    IS_AVAILABLE &&
    window.top === window &&
    new URLSearchParams(window.location.search).get('proto') === PROTO_NAME
  )
}

/** The real ComfyUI, running inside the prototype's frame. */
export function isPrototypeFrame(): boolean {
  return IS_AVAILABLE && window.frameElement?.id === COMFY_FRAME_ID
}
