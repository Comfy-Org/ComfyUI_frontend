/* Self-contained SVG scenes for the compare stories; no network images. */

function svgUrl(svg: string): string {
  return `data:image/svg+xml;charset=utf-8,${encodeURIComponent(svg)}`
}

function scene({ sky, sun }: { sky: string; sun: string }): string {
  return `
    <rect width="400" height="300" fill="${sky}"/>
    <circle cx="300" cy="80" r="40" fill="${sun}"/>
    <path d="M0 220 L90 120 L170 210 L250 100 L400 230 V300 H0 Z" fill="#3b5d3a"/>
    <path d="M0 260 Q200 200 400 260 V300 H0 Z" fill="#6b8f4e"/>
    <g fill="#ffffff" font-family="sans-serif" font-size="14">
      <text x="24" y="40">ComfyUI</text>
      <text x="24" y="60" font-size="8">fine detail 0123456789</text>
    </g>
    <g stroke="#1d2b1c" stroke-width="1">
      ${Array.from({ length: 24 }, (_, i) => `<line x1="${20 + i * 15}" y1="270" x2="${24 + i * 15}" y2="250"/>`).join('')}
    </g>`
}

const DAY = { sky: '#8ec5ff', sun: '#ffd34d' }
const DUSK = { sky: '#f08a5d', sun: '#fff1a8' }

/** Low-resolution input: the scene, blurred. */
export const upscaleBefore = svgUrl(
  `<svg xmlns="http://www.w3.org/2000/svg" width="400" height="300" viewBox="0 0 400 300">
    <filter id="soft"><feGaussianBlur stdDeviation="3"/></filter>
    <g filter="url(#soft)">${scene(DAY)}</g>
  </svg>`
)

function sharpFrame(): string {
  return svgUrl(
    `<svg xmlns="http://www.w3.org/2000/svg" width="1600" height="1200" viewBox="0 0 400 300">${scene(DAY)}</svg>`
  )
}

/** 4× upscale of the same frame: same aspect, sharp. */
export const upscaleAfter = sharpFrame()

/** Kontext input: 4:3, the same sharp frame. */
export const kontextBefore = sharpFrame()

/** Kontext edit: square centre crop of the input, relit to dusk. */
export const kontextAfter = svgUrl(
  `<svg xmlns="http://www.w3.org/2000/svg" width="1024" height="1024" viewBox="50 0 300 300">${scene(DUSK)}</svg>`
)
