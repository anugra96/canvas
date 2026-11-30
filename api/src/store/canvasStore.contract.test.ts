import type { S3Client } from '@aws-sdk/client-s3'
import { createHash } from 'node:crypto'
import { mkdtemp, rm } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import { join } from 'node:path'

import { afterEach, describe, expect, it, vi } from 'vitest'

import type { JsonCanvas } from '@canvas/contract'

import type { CanvasPrincipal } from '../auth'
import {
  CanvasConflictError,
  CanvasNotFoundError,
  type CanvasStore,
} from './canvasStore'
import { FileCanvasStore } from './fileCanvasStore'
import { MemoryCanvasStore } from './memoryCanvasStore'
import { S3CanvasStore } from './s3CanvasStore'

const canvasIdState = vi.hoisted(() => ({ forced: null as string | null }))

vi.mock('@canvas/contract', async (importOriginal) => {
  const actual = await importOriginal<typeof import('@canvas/contract')>()
  return {
    ...actual,
    createCanvasId: () => canvasIdState.forced ?? actual.createCanvasId(),
  }
})

const principal: CanvasPrincipal = {
  subject: 'contract',
  displayName: 'Contract',
  email: 'contract@localhost',
  groups: ['canvas-editors'],
  tenantId: 'app',
}

function canvas(text: string): JsonCanvas {
  return {
    nodes: [{ id: 'card', type: 'text', x: 0, y: 0, width: 120, height: 60, text }],
    edges: [],
  }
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

function fakeS3() {
  const objects = new Map<string, StoredObject>()
  const puts: Array<Record<string, unknown>> = []
  let waiting: Array<() => void> = []
  let reads = 0
  let holdReads = false
  let failCopies = 0
  let failClaims = 0

  const client = {
    async send(command: { constructor: { name: string }; input: Record<string, unknown> }) {
      const name = command.constructor.name
      if (name === 'HeadBucketCommand') return {}
      if (name === 'PutObjectCommand') {
        puts.push(command.input)
        const key = String(command.input.Key)
        const existing = objects.get(key)
        if (command.input.IfNoneMatch === '*' && existing) throw preconditionFailed()
        if (command.input.IfMatch !== undefined && existing?.etag !== command.input.IfMatch) {
          throw preconditionFailed()
        }
        const body = String(command.input.Body)
        if (failClaims > 0 && body.includes('"deletedAt"')) {
          failClaims -= 1
          throw preconditionFailed()
        }
        const etag = md5Etag(body)
        objects.set(key, { body, etag })
        return { ETag: etag }
      }
      if (name === 'GetObjectCommand') {
        const key = String(command.input.Key)
        const object = objects.get(key)
        if (object === undefined) {
          const error = new Error('Not found')
          error.name = 'NoSuchKey'
          throw error
        }
        if (holdReads) {
          reads += 1
          if (reads < 2) {
            await new Promise<void>((resolve) => waiting.push(resolve))
          } else {
            holdReads = false
            const pending = waiting
            waiting = []
            for (const resolve of pending) resolve()
          }
        }
        return { Body: { transformToString: async () => object.body }, ETag: object.etag }
      }
      if (name === 'CopyObjectCommand') {
        if (failCopies > 0) {
          failCopies -= 1
          throw new Error('archive unavailable')
        }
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

  return {
    client: client as unknown as S3Client,
    objects,
    puts,
    beginRace() {
      reads = 0
      holdReads = true
    },
    failNextArchiveCopy() {
      failCopies += 1
    },
    failNextClaim() {
      failClaims += 1
    },
    objectKeys() {
      return [...objects.keys()]
    },
  }
}

interface Adapter {
  name: string
  store: CanvasStore
  puts?: Array<Record<string, unknown>>
  beginRace?: () => void
  failNextArchiveCopy?: () => void
  failNextClaim?: () => void
  objectKeys?: () => string[]
  cleanup: () => Promise<void>
}

const adapters: Array<{
  name: string
  make: () => Promise<Adapter>
}> = [
  {
    name: 'memory',
    make: async () => ({
      name: 'memory',
      store: new MemoryCanvasStore(),
      cleanup: async () => undefined,
    }),
  },
  {
    name: 'file',
    make: async () => {
      const directory = await mkdtemp(join(tmpdir(), 'canvas-contract-'))
      return {
        name: 'file',
        store: new FileCanvasStore(directory),
        cleanup: () => rm(directory, { recursive: true, force: true }),
      }
    },
  },
  {
    name: 's3',
    make: async () => {
      const fake = fakeS3()
      return {
        name: 's3',
        store: new S3CanvasStore({ bucket: 'canvas-contract' }, fake.client),
        puts: fake.puts,
        beginRace: fake.beginRace,
        failNextArchiveCopy: fake.failNextArchiveCopy,
        failNextClaim: fake.failNextClaim,
        objectKeys: fake.objectKeys,
        cleanup: async () => undefined,
      }
    },
  },
]

afterEach(() => {
  canvasIdState.forced = null
})

describe.each(adapters)('$name canvas store contract', ({ make }) => {
  it('lets exactly one of two saves from the same etag win', async () => {
    const adapter = await make()
    try {
      const created = await adapter.store.create('app', 'Race', principal)
      adapter.beginRace?.()

      const [first, second] = await Promise.allSettled([
        adapter.store.save('app', created.id, canvas('first'), created.etag, principal),
        adapter.store.save('app', created.id, canvas('second'), created.etag, principal),
      ])

      const saved = [first, second].filter((result) => result.status === 'fulfilled')
      const conflicted = [first, second].filter((result) => result.status === 'rejected')
      expect(saved).toHaveLength(1)
      expect(conflicted).toHaveLength(1)
      expect(conflicted[0]?.status === 'rejected' && conflicted[0].reason)
        .toBeInstanceOf(CanvasConflictError)

      const winner = saved[0]?.status === 'fulfilled' ? saved[0].value : undefined
      const stored = await adapter.store.get('app', created.id)
      expect(stored?.etag).toBe(winner?.etag)
      expect(stored?.canvas).toEqual(winner?.canvas)
    } finally {
      await adapter.cleanup()
    }
  })

  it('never loses a save that races a remove', async () => {
    const adapter = await make()
    try {
      const created = await adapter.store.create('app', 'Save versus remove', principal)
      adapter.beginRace?.()

      const [saved, removed] = await Promise.allSettled([
        adapter.store.save('app', created.id, canvas('saved'), created.etag, principal),
        adapter.store.remove('app', created.id, created.etag),
      ])

      expect([saved.status, removed.status].filter((status) => status === 'fulfilled'))
        .toHaveLength(1)

      if (saved.status === 'fulfilled') {
        const stored = await adapter.store.get('app', created.id)
        expect(stored?.etag).toBe(saved.value.etag)
        expect(stored?.canvas).toEqual(canvas('saved'))
        expect(removed.status).toBe('rejected')
      } else {
        expect(saved.reason).toSatisfy((reason: unknown) => (
          reason instanceof CanvasConflictError || reason instanceof CanvasNotFoundError
        ))
        expect(await adapter.store.get('app', created.id)).toBeNull()
        expect(await adapter.store.list('app')).toHaveLength(0)
      }
    } finally {
      await adapter.cleanup()
    }
  })

  it('does not remove a version that was saved after the remove etag', async () => {
    const adapter = await make()
    try {
      const created = await adapter.store.create('app', 'Stale remove', principal)
      const saved = await adapter.store.save(
        'app',
        created.id,
        canvas('newer'),
        created.etag,
        principal,
      )

      await expect(adapter.store.remove('app', created.id, created.etag))
        .rejects.toBeInstanceOf(CanvasConflictError)
      expect(await adapter.store.get('app', created.id)).toMatchObject({
        etag: saved.etag,
        canvas: canvas('newer'),
      })
    } finally {
      await adapter.cleanup()
    }
  })

  it('does not overwrite a canvas when create collides on the same id', async () => {
    const adapter = await make()
    try {
      const created = await adapter.store.create('app', 'Original', principal, canvas('original'))
      canvasIdState.forced = created.id

      await expect(adapter.store.create('app', 'Collision', principal, canvas('collision')))
        .rejects.toThrow('Could not allocate a canvas id.')

      const stored = await adapter.store.get('app', created.id)
      expect(stored?.title).toBe('Original')
      expect(stored?.canvas).toEqual(canvas('original'))
      expect(await adapter.store.list('app')).toHaveLength(1)
    } finally {
      await adapter.cleanup()
    }
  })

  it('keeps a canvas live when the archive copy fails and removes it on retry', async () => {
    const adapter = await make()
    if (!adapter.failNextArchiveCopy) {
      await adapter.cleanup()
      return
    }
    try {
      const created = await adapter.store.create('app', 'Half-way archive', principal)
      adapter.failNextArchiveCopy()

      await expect(adapter.store.remove('app', created.id, created.etag))
        .rejects.toThrow('archive unavailable')

      const stored = await adapter.store.get('app', created.id)
      expect(stored?.etag).toBe(created.etag)
      expect(await adapter.store.list('app')).toHaveLength(1)

      await adapter.store.remove('app', created.id, created.etag)
      expect(await adapter.store.get('app', created.id)).toBeNull()
      expect(await adapter.store.list('app')).toHaveLength(0)
    } finally {
      await adapter.cleanup()
    }
  })

  it('keeps the archive copy and the live canvas when the remove claim fails', async () => {
    const adapter = await make()
    if (!adapter.failNextClaim || !adapter.objectKeys) {
      await adapter.cleanup()
      return
    }
    try {
      const created = await adapter.store.create('app', 'Half-way claim', principal)
      adapter.failNextClaim()

      await expect(adapter.store.remove('app', created.id, created.etag))
        .rejects.toBeInstanceOf(CanvasConflictError)

      expect(await adapter.store.get('app', created.id)).not.toBeNull()
      expect(await adapter.store.list('app')).toHaveLength(1)
      expect(adapter.objectKeys()).toContain(`tenants/app/deleted/${created.id}.json`)

      await adapter.store.remove('app', created.id, created.etag)
      expect(await adapter.store.get('app', created.id)).toBeNull()
      expect(await adapter.store.list('app')).toHaveLength(0)
    } finally {
      await adapter.cleanup()
    }
  })

  it('sends the S3 conditional write for each operation', async () => {
    const adapter = await make()
    if (adapter.name !== 's3' || !adapter.puts) {
      await adapter.cleanup()
      return
    }
    try {
      const created = await adapter.store.create('app', 'Conditions', principal)
      expect(adapter.puts[0]).toMatchObject({ IfNoneMatch: '*' })
      const saved = await adapter.store.save('app', created.id, canvas('saved'), created.etag, principal)
      expect(adapter.puts[1]?.IfMatch).toBeDefined()
      const renamed = await adapter.store.rename('app', created.id, 'Renamed', saved.etag, principal)
      expect(adapter.puts[2]?.IfMatch).toBeDefined()
      await adapter.store.remove('app', created.id, renamed.etag)
      expect(adapter.puts[3]?.IfMatch).toBeDefined()
    } finally {
      await adapter.cleanup()
    }
  })
})
