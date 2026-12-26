import { execFile } from 'node:child_process'
import { existsSync } from 'node:fs'
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises'
import { tmpdir } from 'node:os'
import path from 'node:path'
import { promisify } from 'node:util'

import { GetObjectCommand, S3Client } from '@aws-sdk/client-s3'

import { isConfirmedCardFingerprint } from './card-confirmed-fingerprints'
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

const JXL_DECODER = process.env.JXL_DECODER_PATH?.trim() || 'djxl'
const JXL_DECODE_TIMEOUT_MS = 60_000
const execFileAsync = promisify(execFile)

/** JPEG XL：裸码流以 ff 0a 开头；容器以 12 字节的 `JXL ` box 开头。 */
export function isJxlBuffer(bytes: Buffer): boolean {
  if (bytes.length >= 2 && bytes[0] === 0xff && bytes[1] === 0x0a) return true
  return (
    bytes.length >= 12 &&
    bytes[0] === 0x00 &&
    bytes[1] === 0x00 &&
    bytes[2] === 0x00 &&
    bytes[3] === 0x0c &&
    bytes[4] === 0x4a &&
    bytes[5] === 0x58 &&
    bytes[6] === 0x4c &&
    bytes[7] === 0x20 &&
    bytes[8] === 0x0d &&
    bytes[9] === 0x0a &&
    bytes[10] === 0x87 &&
    bytes[11] === 0x0a
  )
}

function bufferContext(bytes: Buffer): string {
  const head = bytes.subarray(0, 12).toString('hex') || '空'
  return `${bytes.length} 字节，文件头 ${head}`
}

/**
 * sharp 的预编译 libvips 不带 libjxl，JXL 只能借助外部 djxl 临时解码为 PNG 再交给 sharp。
 * 不修改 S3 中的原文件，仅在临时目录中转换后删除。
 */
async function decodeJxlToPng(bytes: Buffer): Promise<Buffer> {
  const dir = await mkdtemp(path.join(tmpdir(), 'card-fp-jxl-'))
  const inputPath = path.join(dir, 'input.jxl')
  const outputPath = path.join(dir, 'output.png')
  try {
    await writeFile(inputPath, bytes)
    await execFileAsync(JXL_DECODER, ['--quiet', inputPath, outputPath], {
      maxBuffer: 4 * 1024 * 1024,
      timeout: JXL_DECODE_TIMEOUT_MS,
    })
    return await readFile(outputPath)
  } catch (error) {
    const code = (error as NodeJS.ErrnoException).code
    if (code === 'ENOENT') {
      throw new Error(
        `找不到 JXL 解码器 ${JXL_DECODER}（macOS: brew install jpeg-xl；Debian/Ubuntu: apt install libjxl-tools；或用 JXL_DECODER_PATH 指定）`,
      )
    }
    const stderr = (error as { stderr?: unknown }).stderr
    const detail =
      typeof stderr === 'string' && stderr.trim()
        ? stderr.trim().split('\n').slice(-3).join(' ')
        : error instanceof Error
          ? error.message
          : String(error)
    throw new Error(`JXL 解码失败：${detail}`)
  } finally {
    await rm(dir, { recursive: true, force: true })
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
    if (!isJxlBuffer(bytes)) {
      // 附带字节数与文件头魔数，方便区分「对象不是图片」「被截断」「格式不受支持」。
      const message = error instanceof Error ? error.message : String(error)
      throw new Error(`${message}（${bufferContext(bytes)}）`)
    }
    let png: Buffer
    try {
      png = await decodeJxlToPng(bytes)
    } catch (decodeError) {
      const sharpMessage = error instanceof Error ? error.message : String(error)
      const decodeMessage =
        decodeError instanceof Error ? decodeError.message : String(decodeError)
      throw new Error(`${sharpMessage}；${decodeMessage}（${bufferContext(bytes)}）`)
    }
    try {
      const fingerprint = await createCardImageFingerprint(png)
      return { ...fingerprint, mediaId: media.id, filename: media.filename ?? null }
    } catch (decodedError) {
      const message = decodedError instanceof Error ? decodedError.message : String(decodedError)
      throw new Error(`${message}（JXL 解码后 PNG：${bufferContext(png)}）`)
    }
  }
}

/** 只接受当前算法版本且带 mediaId 的已存储指纹，旧版本会在下次刷新时被替换。 */
export function parseStoredCardFingerprints(value: unknown): StoredCardFingerprint[] {
  if (!Array.isArray(value)) return []
  const parsed: StoredCardFingerprint[] = []
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue
    const candidate = entry as Record<string, unknown>
    if (isConfirmedCardFingerprint(entry)) continue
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
