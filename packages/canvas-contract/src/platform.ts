import type { JsonCanvas } from './jsonCanvas'

export const PLATFORMS = ['aws'] as const

export type Platform = (typeof PLATFORMS)[number]

export function isPlatform(value: unknown): value is Platform {
  return PLATFORMS.includes(value as Platform)
}

export function canvasPlatform(
  canvas: Partial<Pick<JsonCanvas, 'app'>>,
): Platform | undefined {
  const platform = canvas.app?.platform
  return isPlatform(platform) ? platform : undefined
}

export function withCanvasPlatform(
  canvas: JsonCanvas,
  platform: Platform | undefined,
): JsonCanvas {
  if (!canvas.app?.profile) return canvas
  const app = { ...canvas.app }
  if (platform === undefined) delete app.platform
  else app.platform = platform
  return { ...canvas, app }
}
