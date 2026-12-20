import { existsSync } from 'node:fs'
import { readFile } from 'node:fs/promises'
import path from 'node:path'

import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'

import {
  CARD_FINGERPRINT_VERSION,
  createCardImageFingerprint,
  isCardImageFingerprint,
  type CardImageFingerprint,
} from './card-image-fingerprint'

export interface StoredCardFingerprint extends CardImageFingerprint {
  mediaId: number
  filename: string | null
}

export interface FingerprintMediaLike {
  id: number
  filename?: string | null
  prefix?: string | null
  _objectKey?: string | null
}

export interface MediaBytesReader {
  read(media: FingerprintMediaLike): Promise<Buffer>
  destroy(): void
}

function mediaDir(): string {
  return path.resolve(process.cwd(), 'media')
}

async function readLocalMedia(filename: string): Promise<Buffer | null> {
  const dir = mediaDir()
  const candidates = [
    path.join(dir, filename),
    path.join(dir, filename.replace(/-\d+(\.[A-Za-z0-9]+)$/, '$1')),
  ]
  for (const candidate of candidates) {
    if (existsSync(candidate)) return readFile(candidate)
  }
  return null
}

function createS3Client(): S3Client | null {
  const bucket = process.env.S3_BUCKET
  const key = process.env.S3_KEY
  const secret = process.env.S3_SECRET
  if (!bucket || !key || !secret) return null
  return new S3Client({
    endpoint: process.env.S3_ENDPOINT || undefined,
    region: process.env.S3_REGION || 'auto',
    credentials: { accessKeyId: key, secretAccessKey: secret },
    requestHandler: {
      httpAgent: { keepAlive: true, maxSockets: 100 },
      httpsAgent: { keepAlive: true, maxSockets: 100 },
      requestTimeout: 8000,
      throwOnRequestTimeout: true,
      socketTimeout: 10000,
    },
  })
}

function isObjectNotFound(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const candidate = error as { name?: unknown; Code?: unknown; $metadata?: { httpStatusCode?: unknown } }
  return (
    candidate.name === 'NotFound' ||
    candidate.name === 'NoSuchKey' ||
    candidate.Code === 'NoSuchKey' ||
    candidate.$metadata?.httpStatusCode === 404
  )
}

export function createMediaBytesReader(): MediaBytesReader {
  const s3 = createS3Client()
  return {
    async read(media) {
      const filename = media.filename?.trim()
      if (!filename) throw new Error(`media #${media.id} 没有 filename`)
      const local = await readLocalMedia(filename)
      if (local) return local
      if (!s3) throw new Error(`media #${media.id} 本地文件不存在且未配置 S3`)
      const prefix = media.prefix?.trim() || 'media'
      const objectKey = media._objectKey?.trim()
      const keys = objectKey
        ? [`${prefix}/${objectKey}/${filename}`, `${prefix}/${filename}`]
        : [`${prefix}/${filename}`]
      let lastError: unknown
      for (const key of keys) {
        try {
          const response = await s3.send(
            new GetObjectCommand({ Bucket: process.env.S3_BUCKET, Key: key }),
          )
          const bytes = await response.Body?.transformToByteArray()
          if (!bytes) throw new Error(`media #${media.id} 对象读取为空：${key}`)
          return Buffer.from(bytes)
        } catch (error) {
          lastError = error
          if (!isObjectNotFound(error)) throw error
        }
      }
      throw lastError instanceof Error ? lastError : new Error(`media #${media.id} 读取失败`)
    },
    destroy() {
      s3?.destroy()
    },
  }
}

export async function computeFingerprintForMedia(
  media: FingerprintMediaLike,
  reader: MediaBytesReader,
): Promise<StoredCardFingerprint> {
  const bytes = await reader.read(media)
  try {
    const fingerprint = await createCardImageFingerprint(bytes)
    return { ...fingerprint, mediaId: media.id, filename: media.filename ?? null }
  } catch (error) {
    // 附带字节数与文件头魔数，方便区分「对象不是图片」「被截断」「格式不受支持」。
    const message = error instanceof Error ? error.message : String(error)
    const head = bytes.subarray(0, 12).toString('hex') || '空'
    throw new Error(`${message}（${bytes.length} 字节，文件头 ${head}）`)
  }
}

/** 只接受当前算法版本且带 mediaId 的已存储指纹，旧版本会在下次刷新时被替换。 */
export function parseStoredCardFingerprints(value: unknown): StoredCardFingerprint[] {
  if (!Array.isArray(value)) return []
  const parsed: StoredCardFingerprint[] = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue
    const candidate = entry as Record<string, unknown>
    if (typeof candidate.mediaId !== 'number') continue
    if (candidate.version !== CARD_FINGERPRINT_VERSION) continue
    if (!isCardImageFingerprint(candidate)) continue
    parsed.push(candidate as unknown as StoredCardFingerprint)
  }
  return parsed
}

export function storedFingerprintsEqual(
  left: readonly StoredCardFingerprint[],
  right: readonly StoredCardFingerprint[],
): boolean {
  if (left.length !== right.length) return false
  return left.every((a, index) => {
    const b = right[index]
    if (!b) return false
    return (
      a.mediaId === b.mediaId &&
      (a.filename ?? null) === (b.filename ?? null) &&
      a.version === b.version &&
      a.artPHash === b.artPHash &&
      a.artDHash === b.artDHash &&
      a.fullPHash === b.fullPHash &&
      a.palette.length === b.palette.length &&
      a.palette.every((value, i) => value === b.palette[i])
    )
  })
}

export function mediaIdsFromRelations(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  const ids: number[] = []
  for (const entry of value) {
    if (typeof entry === 'number') {
      ids.push(entry)
    } else if (typeof entry === 'string' && /^\d+$/.test(entry)) {
      ids.push(Number(entry))
    } else if (entry && typeof entry === 'object' && 'id' in entry) {
      const id = (entry as { id?: unknown }).id
      if (typeof id === 'number') ids.push(id)
      else if (typeof id === 'string' && /^\d+$/.test(id)) ids.push(Number(id))
    }
  }
  return [...new Set(ids)]
}
