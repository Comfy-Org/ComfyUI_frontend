import type { WebSocketRoute } from '@playwright/test'

/** Sends each host frame to the Agent socket in order. */
export function sendHostFrames(
  socket: WebSocketRoute,
  frames: readonly unknown[],
): void {
  for (const frame of frames) socket.send(JSON.stringify(frame))
}
