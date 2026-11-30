import type { S3Client } from '@aws-sdk/client-s3'
import { createHash } from 'node:crypto'

import { describe, expect, it } from 'vitest'

import type { CanvasPrincipal } from '../auth'
import { CanvasConflictError } from './canvasStore'
import { S3CanvasStore } from './s3CanvasStore'

const principal: CanvasPrincipal = {
  subject: 'local-dev',
  displayName: 'Local Dev',
  email: 'dev@localhost',
  groups: ['canvas-editors'],
  tenantId: 'local',
}

interface StoredObject {
  body: string
  etag: string
}

function md5Etag(body: string): string {
  return `"${createHash('md5').update(body).digest('hex')}"`
}

function preconditionFailed(): Error {
  const error = new Error('Precondition failed')
  error.name = 'PreconditionFailed'
  return error
}

function fakeClient() {
  const objects = new Map<string, StoredObject>()
  const client = {
    async send(command: { constructor: { name: string }; input: Record<string, unknown> }) {
      const name = command.constructor.name
      if (name === 'HeadBucketCommand') return {}
      if (name === 'PutObjectCommand') {
        const key = String(command.input.Key)
        const existing = objects.get(key)
        if (command.input.IfNoneMatch === '*' && existing) throw preconditionFailed()
        if (command.input.IfMatch !== undefined && existing?.etag !== command.input.IfMatch) {
          throw preconditionFailed()
        }
        const body = String(command.input.Body)
        objects.set(key, { body, etag: md5Etag(body) })
        return { ETag: md5Etag(body) }
      }
      if (name === 'GetObjectCommand') {
        const object = objects.get(String(command.input.Key))
        if (object === undefined) {
          const error = new Error('Not found')
          error.name = 'NoSuchKey'
          throw error
        }
        return { Body: { transformToString: async () => object.body }, ETag: object.etag }
      }
      if (name === 'CopyObjectCommand') {
        const source = String(command.input.CopySource).replace(/^[^/]+\//, '')
        const original = objects.get(source)
        if (original === undefined) throw new Error(`Missing copy source ${source}`)
        objects.set(String(command.input.Key), { ...original })
        return {}
      }
      if (name === 'DeleteObjectCommand') {
        objects.delete(String(command.input.Key))
        return {}
      }
      if (name === 'ListObjectsV2Command') {
        const prefix = String(command.input.Prefix ?? '')
        return {
          IsTruncated: false,
          Contents: [...objects.keys()]
            .filter((key) => key.startsWith(prefix))
            .map((Key) => ({ Key })),
        }
      }
      throw new Error(`Unexpected command ${name}`)
    },
  }
  return { client: client as unknown as S3Client, objects }
}

describe('S3CanvasStore', () => {
  it('creates, reads, saves, and lists canvases', async () => {
    const { client, objects } = fakeClient()
    const store = new S3CanvasStore({ bucket: 'canvas-test' }, client)
    const created = await store.create('local', 'Test canvas', principal)
    expect(created.title).toBe('Test canvas')
    expect(objects.size).toBe(1)

    const read = await store.get('local', created.id)
    expect(read?.id).toBe(created.id)

    const saved = await store.save(
      'local',
      created.id,
      { nodes: [], edges: [] },
      created.etag,
      principal,
    )
    expect(saved.etag).not.toBe(created.etag)
    expect(read?.etag).toBe(created.etag)

    await store.create('local', 'Second canvas', principal)
    const list = await store.list('local')
    expect(list.map((canvas) => canvas.title).sort()).toEqual(['Second canvas', 'Test canvas'])
    expect(list[0]).toMatchObject({ nodeCount: 0, edgeCount: 0, profile: 'raw' })
  })

  it('rejects a stale save', async () => {
    const { client } = fakeClient()
    const store = new S3CanvasStore({ bucket: 'canvas-test' }, client)
    const created = await store.create('local', 'Conflict canvas', principal)
    await expect(store.save('local', created.id, { nodes: [], edges: [] }, 'stale', principal))
      .rejects.toBeInstanceOf(CanvasConflictError)
  })

  it('moves a removed canvas outside the listed prefix', async () => {
    const { client, objects } = fakeClient()
    const store = new S3CanvasStore({ bucket: 'canvas-test' }, client)
    const created = await store.create('local', 'Removed canvas', principal)

    await store.remove('local', created.id, created.etag)

    expect(await store.list('local')).toHaveLength(0)
    expect([...objects.keys()]).toEqual([`tenants/local/deleted/${created.id}.json`])
  })
})
