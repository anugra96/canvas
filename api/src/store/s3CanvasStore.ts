import {
  CopyObjectCommand,
  CreateBucketCommand,
  DeleteObjectCommand,
  GetObjectCommand,
  HeadBucketCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
} from '@aws-sdk/client-s3'

import {
  CURRENT_CANVAS_DOCUMENT_SCHEMA_VERSION,
  EMPTY_CANVAS,
  createCanvasId,
  migrateCanvasDocument,
  type CanvasDocument,
  type CanvasSummary,
  type JsonCanvas,
} from '@canvas/contract'

import type { CanvasPrincipal } from '../auth'
import {
  CanvasConflictError,
  CanvasNotFoundError,
  summarize,
  type CanvasStore,
} from './canvasStore'

const SAFE_SEGMENT = /^[A-Za-z0-9_-]{1,128}$/

export interface S3CanvasStoreOptions {
  bucket: string
  region?: string
  endpoint?: string
  accessKeyId?: string
  secretAccessKey?: string
}

function now(): string {
  return new Date().toISOString()
}

function nextEtag(): string {
  return crypto.randomUUID()
}

function safeSegment(value: string): string {
  if (!SAFE_SEGMENT.test(value)) throw new CanvasNotFoundError(value)
  return value
}

function objectKey(tenantId: string, id: string): string {
  return `tenants/${safeSegment(tenantId)}/canvases/${safeSegment(id)}.json`
}

// Outside tenantPrefix, so list() never returns deleted canvases.
function deletedObjectKey(tenantId: string, id: string): string {
  return `tenants/${safeSegment(tenantId)}/deleted/${safeSegment(id)}.json`
}

function tenantPrefix(tenantId: string): string {
  return `tenants/${safeSegment(tenantId)}/canvases/`
}

type S3CanvasDocument = CanvasDocument & { deletedAt?: string }

interface ReadDocument {
  document: CanvasDocument
  etag: string
}

function isDeleted(document: CanvasDocument): boolean {
  return typeof (document as S3CanvasDocument).deletedAt === 'string'
}

function isPreconditionFailed(error: unknown): boolean {
  const candidate = error as {
    name?: string
    code?: string
    $metadata?: { httpStatusCode?: number }
  }
  return candidate.name === 'PreconditionFailed'
    || candidate.code === 'PreconditionFailed'
    || candidate.$metadata?.httpStatusCode === 412
}

export class S3CanvasStore implements CanvasStore {
  private readonly client: S3Client
  private readonly bucket: string
  private ready: Promise<void> | null = null

  constructor(options: S3CanvasStoreOptions, client?: S3Client) {
    this.bucket = options.bucket
    this.client = client ?? new S3Client({
      region: options.region ?? 'us-east-1',
      ...(options.endpoint ? { endpoint: options.endpoint, forcePathStyle: true } : {}),
      ...(options.accessKeyId && options.secretAccessKey
        ? {
          credentials: {
            accessKeyId: options.accessKeyId,
            secretAccessKey: options.secretAccessKey,
          },
        }
        : {}),
    })
  }

  private async ensureBucket(): Promise<void> {
    this.ready ??= (async () => {
      try {
        await this.client.send(new HeadBucketCommand({ Bucket: this.bucket }))
      } catch (error) {
        const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
        if (status !== 404) throw error
        try {
          await this.client.send(new CreateBucketCommand({ Bucket: this.bucket }))
        } catch (createError) {
          const code = (createError as { name?: string }).name
          if (code !== 'BucketAlreadyOwnedByYou' && code !== 'BucketAlreadyExists') throw createError
        }
      }
    })()
    return this.ready
  }

  private async readDocument(tenantId: string, id: string): Promise<ReadDocument | null> {
    await this.ensureBucket()
    try {
      const response = await this.client.send(new GetObjectCommand({
        Bucket: this.bucket,
        Key: objectKey(tenantId, id),
      }))
      const body = await response.Body?.transformToString()
      if (!body || !response.ETag) return null
      return {
        document: migrateCanvasDocument(JSON.parse(body) as CanvasDocument),
        etag: response.ETag,
      }
    } catch (error) {
      if ((error as { name?: string }).name === 'NoSuchKey') return null
      const status = (error as { $metadata?: { httpStatusCode?: number } }).$metadata?.httpStatusCode
      if (status === 404) return null
      throw error
    }
  }

  private async writeDocument(
    tenantId: string,
    document: CanvasDocument,
    condition: { ifMatch?: string; ifNoneMatch?: string } = {},
  ): Promise<void> {
    await this.ensureBucket()
    await this.client.send(new PutObjectCommand({
      Bucket: this.bucket,
      Key: objectKey(tenantId, document.id),
      Body: `${JSON.stringify(document, null, 2)}\n`,
      ContentType: 'application/json',
      ...(condition.ifMatch === undefined ? {} : { IfMatch: condition.ifMatch }),
      ...(condition.ifNoneMatch === undefined ? {} : { IfNoneMatch: condition.ifNoneMatch }),
    }))
  }

  private async latestAfterPrecondition(tenantId: string, id: string): Promise<never> {
    const latest = await this.readDocument(tenantId, id)
    if (!latest || isDeleted(latest.document)) throw new CanvasNotFoundError(id)
    throw new CanvasConflictError(latest.document)
  }

  async list(tenantId: string): Promise<CanvasSummary[]> {
    await this.ensureBucket()
    const documents: CanvasDocument[] = []
    let continuationToken: string | undefined
    do {
      const response = await this.client.send(new ListObjectsV2Command({
        Bucket: this.bucket,
        Prefix: tenantPrefix(tenantId),
        ContinuationToken: continuationToken,
      }))
      for (const object of response.Contents ?? []) {
        if (!object.Key?.endsWith('.json')) continue
        const body = await this.client.send(new GetObjectCommand({
          Bucket: this.bucket,
          Key: object.Key,
        }))
        const text = await body.Body?.transformToString()
        if (!text) continue
        try {
          const document = migrateCanvasDocument(JSON.parse(text) as CanvasDocument)
          if (!isDeleted(document)) documents.push(document)
        } catch {
          continue
        }
      }
      continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined
    } while (continuationToken)

    return documents
      .map(summarize)
      .sort((left, right) => right.updatedAt.localeCompare(left.updatedAt))
  }

  async create(
    tenantId: string,
    title: string,
    principal: CanvasPrincipal,
    canvas: JsonCanvas = structuredClone(EMPTY_CANVAS),
  ): Promise<CanvasDocument> {
    for (let attempt = 0; attempt < 3; attempt += 1) {
      const document: CanvasDocument = {
        id: createCanvasId(),
        title,
        schemaVersion: CURRENT_CANVAS_DOCUMENT_SCHEMA_VERSION,
        etag: nextEtag(),
        updatedAt: now(),
        updatedBy: principal.displayName,
        nodeCount: canvas.nodes?.length ?? 0,
        edgeCount: canvas.edges?.length ?? 0,
        canvas: structuredClone(canvas),
      }
      try {
        await this.writeDocument(tenantId, document, { ifNoneMatch: '*' })
        return document
      } catch (error) {
        if (!isPreconditionFailed(error)) throw error
      }
    }
    throw new Error('Could not allocate a canvas id.')
  }

  async get(tenantId: string, id: string): Promise<CanvasDocument | null> {
    const latest = await this.readDocument(tenantId, id)
    return latest && !isDeleted(latest.document) ? latest.document : null
  }

  async save(
    tenantId: string,
    id: string,
    canvas: JsonCanvas,
    ifMatch: string,
    principal: CanvasPrincipal,
  ): Promise<CanvasDocument> {
    const current = await this.readDocument(tenantId, id)
    if (!current || isDeleted(current.document)) throw new CanvasNotFoundError(id)
    if (current.document.etag !== ifMatch) throw new CanvasConflictError(current.document)
    const next: CanvasDocument = {
      ...current.document,
      etag: nextEtag(),
      updatedAt: now(),
      updatedBy: principal.displayName,
      nodeCount: canvas.nodes?.length ?? 0,
      edgeCount: canvas.edges?.length ?? 0,
      canvas,
    }
    try {
      await this.writeDocument(tenantId, next, { ifMatch: current.etag })
    } catch (error) {
      if (!isPreconditionFailed(error)) throw error
      await this.latestAfterPrecondition(tenantId, id)
    }
    return next
  }
  async rename(
    tenantId: string,
    id: string,
    title: string,
    ifMatch: string,
    principal: CanvasPrincipal,
  ): Promise<CanvasDocument> {
    const current = await this.readDocument(tenantId, id)
    if (!current || isDeleted(current.document)) throw new CanvasNotFoundError(id)
    if (current.document.etag !== ifMatch) throw new CanvasConflictError(current.document)
    const next: CanvasDocument = {
      ...current.document,
      title,
      etag: nextEtag(),
      updatedAt: now(),
      updatedBy: principal.displayName,
    }
    try {
      await this.writeDocument(tenantId, next, { ifMatch: current.etag })
    } catch (error) {
      if (!isPreconditionFailed(error)) throw error
      await this.latestAfterPrecondition(tenantId, id)
    }
    return next
  }

  async remove(tenantId: string, id: string, ifMatch: string): Promise<void> {
    const current = await this.readDocument(tenantId, id)
    if (!current || isDeleted(current.document)) throw new CanvasNotFoundError(id)
    if (current.document.etag !== ifMatch) throw new CanvasConflictError(current.document)
    const claimed: S3CanvasDocument = {
      ...current.document,
      deletedAt: now(),
    }
    // Archive before hiding the live object so a failed copy leaves a retryable canvas.
    await this.client.send(new CopyObjectCommand({
      Bucket: this.bucket,
      CopySource: `${this.bucket}/${objectKey(tenantId, id)}`,
      Key: deletedObjectKey(tenantId, id),
    }))
    try {
      await this.writeDocument(tenantId, claimed, { ifMatch: current.etag })
    } catch (error) {
      if (!isPreconditionFailed(error)) throw error
      await this.latestAfterPrecondition(tenantId, id)
    }
    await this.client.send(new DeleteObjectCommand({
      Bucket: this.bucket,
      Key: objectKey(tenantId, id),
    }))
  }
}
