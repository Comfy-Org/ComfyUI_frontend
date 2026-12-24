/** Prototype only: DES-1417, "use your own assistant with ComfyUI open beside it". */

const PROTO_NAME = 'des-1417'
export const COMFY_FRAME_ID = 'des-1417-comfyui'

/** The page the person opens: mock assistant chat with ComfyUI in a frame. */
export function isPrototypeShell(): boolean {
  return (
    import.meta.env.DEV &&
    window.top === window &&
    new URLSearchParams(window.location.search).get('proto') === PROTO_NAME
  )
}

/** The real ComfyUI, running inside the prototype's frame. */
export function isPrototypeFrame(): boolean {
  return import.meta.env.DEV && window.frameElement?.id === COMFY_FRAME_ID
}
