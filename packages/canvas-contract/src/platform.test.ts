import { describe, expect, it } from 'vitest'

import type { JsonCanvas } from './jsonCanvas'
import { canvasPlatform, withCanvasPlatform } from './platform'
import { canvasProfileMetadataSchema } from './profile'

function canvas(app?: JsonCanvas['app']): JsonCanvas {
  return { nodes: [], edges: [], ...(app ? { app } : {}) }
}

describe('canvas platform', () => {
  it('reads only stored platform values', () => {
    expect(canvasPlatform(canvas())).toBeUndefined()
    expect(canvasPlatform(canvas({ profile: 'systems', profileVersion: 5, platform: 'aws' })))
      .toBe('aws')
    expect(canvasPlatform({
      app: { profile: 'systems', profileVersion: 5, platform: 'gcp' } as unknown as JsonCanvas['app'],
    })).toBeUndefined()
  })

  it('writes and deletes app.platform without touching other app keys', () => {
    const base = canvas({ profile: 'systems', profileVersion: 5, scope: 'container' })
    const withPlatform = withCanvasPlatform(base, 'aws')

    expect(withPlatform.app).toEqual({
      profile: 'systems',
      profileVersion: 5,
      scope: 'container',
      platform: 'aws',
    })
    expect(withCanvasPlatform(withPlatform, undefined).app).toEqual(base.app)
  })

  it('leaves a canvas without a profile unchanged', () => {
    const empty = canvas()
    expect(withCanvasPlatform(empty, 'aws')).toBe(empty)
  })

  it('accepts aws in canvas metadata and rejects unknown platforms', () => {
    const metadata = { profile: 'systems', profileVersion: 5, platform: 'aws' }
    expect(canvasProfileMetadataSchema.safeParse(metadata).success).toBe(true)
    expect(canvasProfileMetadataSchema.safeParse({ ...metadata, platform: 'gcp' }).success).toBe(false)
  })
})
