// 为卡牌图片批量生成视觉指纹并写回 cards.image_fingerprints。
// 用法：npm run fingerprints
// 可选环境变量：
//   FINGERPRINT_FORCE=1         忽略已有指纹，全部重新计算
//   FINGERPRINT_CONCURRENCY=4   同时读取/计算的图片数量（1-16）
//   FINGERPRINT_BATCH_SIZE=100  每批写回数据库的卡牌数
import configPromise from '@payload-config'
import { getPayload, type Payload } from 'payload'

import { parseConfirmedCardFingerprints } from '../src/lib/card-confirmed-fingerprints'
import {
  computeFingerprintForMedia,
  createMediaBytesReader,
  parseStoredCardFingerprints,
  storedFingerprintsEqual,
  type FingerprintMediaLike,
  type StoredCardFingerprint,
} from '../src/lib/card-fingerprints-server'

interface CardRow {
  id: number
  name: string | null
  image_fingerprints: unknown
  media_ids: number[] | null
}

interface MediaRow {
  id: number
  filename: string | null
  prefix: string | null
  _objectkey: string | null
}

interface PgPool {
  query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }>
}

function getPgPool(payload: Payload): PgPool {
  const pool = (payload.db as unknown as { pool?: PgPool }).pool
  if (!pool?.query) throw new Error('当前数据库适配器未提供 pool，无法执行批量指纹脚本')
  return pool
}

function intEnv(name: string, fallback: number, min: number, max: number): number {
  const parsed = Number.parseInt(process.env[name] ?? '', 10)
  if (!Number.isFinite(parsed)) return fallback
  return Math.min(max, Math.max(min, parsed))
}

function boolEnv(name: string): boolean {
  const value = process.env[name]?.trim().toLowerCase()
  return value === '1' || value === 'true' || value === 'yes'
}

function chunks<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size))
  }
  return result
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}

async function loadMediaRows(
  pool: PgPool,
  mediaIds: number[],
): Promise<Map<number, FingerprintMediaLike>> {
  const mediaById = new Map<number, FingerprintMediaLike>()
  for (const ids of chunks(mediaIds, 500)) {
    const result = (await pool.query(
      'SELECT id, filename, prefix, _objectkey FROM media WHERE id = ANY($1::int[])',
      [ids],
    )) as { rows: MediaRow[] }
    for (const row of result.rows) {
      mediaById.set(row.id, {
        id: row.id,
        filename: row.filename,
        prefix: row.prefix,
        _objectKey: row._objectkey,
      })
    }
  }
  return mediaById
}

async function applyUpdates(
  pool: PgPool,
  batch: Array<{ id: number; fingerprints: unknown[] }>,
): Promise<void> {
  if (batch.length === 0) return
  await pool.query(
    `UPDATE cards AS c
     SET image_fingerprints = d.fp, updated_at = NOW()
     FROM jsonb_to_recordset($1::jsonb) AS d(id integer, fp jsonb)
     WHERE c.id = d.id`,
    [JSON.stringify(batch.map((item) => ({ id: item.id, fp: item.fingerprints })))],
  )
}

async function main() {
  const payload = await getPayload({ config: configPromise })
  const pool = getPgPool(payload)
  const force = boolEnv('FINGERPRINT_FORCE')
  const concurrency = intEnv('FINGERPRINT_CONCURRENCY', 4, 1, 16)
  const batchSize = intEnv('FINGERPRINT_BATCH_SIZE', 100, 1, 500)

  console.log('[fingerprints] 读取卡牌与图片关联…')
  const cardResult = (await pool.query(
    `SELECT c.id, c.name, c.image_fingerprints,
            COALESCE(
              array_agg(r.media_id ORDER BY r.id) FILTER (WHERE r.media_id IS NOT NULL),
              '{}'
            ) AS media_ids
     FROM cards c
     LEFT JOIN cards_rels r ON r.parent_id = c.id AND r.path = 'images'
     GROUP BY c.id
     ORDER BY c.id`,
  )) as { rows: CardRow[] }
  const cards = cardResult.rows
  const cardMediaIds = cards.map((card) => ({
    card,
    mediaIds: [...new Set((card.media_ids ?? []).map(Number))],
  }))
  const neededMediaIds = [
    ...new Set(cardMediaIds.flatMap((entry) => entry.mediaIds)),
  ].sort((a, b) => a - b)
  const neededMediaIdSet = new Set(neededMediaIds)
  console.log(`[fingerprints] 卡牌 ${cards.length} 张，引用图片 ${neededMediaIds.length} 张（去重）`)

  const mediaById = await loadMediaRows(pool, neededMediaIds)
  const cache = new Map<number, StoredCardFingerprint>()
  if (!force) {
    for (const card of cards) {
      for (const entry of parseStoredCardFingerprints(card.image_fingerprints)) {
        if (!neededMediaIdSet.has(entry.mediaId) || cache.has(entry.mediaId)) continue
        const media = mediaById.get(entry.mediaId)
        // media 记录缺失时保留已有指纹；文件名变化说明图片可能已替换，需要重新计算。
        if (!media || (entry.filename ?? null) === (media.filename ?? null)) {
          cache.set(entry.mediaId, entry)
        }
      }
    }
  }
  const reusedCount = cache.size
  const toCompute = neededMediaIds.filter((id) => !cache.has(id))
  const failures = new Map<number, string>()
  let nextIndex = 0
  let computed = 0

  // 提前建立 media → 卡牌 的引用关系，失败时立刻打印原因，不必等整批跑完。
  const cardRefs = new Map<number, string[]>()
  for (const { card, mediaIds } of cardMediaIds) {
    for (const mediaId of mediaIds) {
      const refs = cardRefs.get(mediaId) ?? []
      if (refs.length < 5) refs.push(`#${card.id}${card.name ? ` (${card.name})` : ''}`)
      cardRefs.set(mediaId, refs)
    }
  }
  const recordFailure = (mediaId: number, message: string) => {
    failures.set(mediaId, message)
    const refs = cardRefs.get(mediaId)
    const suffix = refs && refs.length > 0 ? `，影响卡牌 ${refs.join('、')}` : ''
    console.warn(`! media #${mediaId}: ${message}${suffix}`)
  }

  if (toCompute.length > 0) {
    console.log(
      `[fingerprints] 复用已有指纹 ${reusedCount} 张，待计算 ${toCompute.length} 张（并发 ${concurrency}）`,
    )
    const reader = createMediaBytesReader()
    try {
      const workerCount = Math.min(concurrency, toCompute.length)
      await Promise.all(
        Array.from({ length: workerCount }, async () => {
          for (;;) {
            const index = nextIndex
            nextIndex += 1
            if (index >= toCompute.length) return
            const mediaId = toCompute[index]!
            const media = mediaById.get(mediaId)
            if (!media) {
              recordFailure(mediaId, `media #${mediaId} 不存在`)
            } else {
              try {
                cache.set(mediaId, await computeFingerprintForMedia(media, reader))
                computed += 1
              } catch (error) {
                recordFailure(mediaId, errorMessage(error))
              }
            }
            const done = computed + failures.size
            if (done % 50 === 0 || done === toCompute.length) {
              console.log(
                `[fingerprints] 进度 ${done}/${toCompute.length}（成功 ${computed}，失败 ${failures.size}）`,
              )
            }
          }
        }),
      )
    } finally {
      reader.destroy()
    }
  } else {
    console.log(`[fingerprints] 全部 ${reusedCount} 张图片已有指纹，无需计算`)
  }

  let unchangedCount = 0
  const updates: Array<{ id: number; fingerprints: unknown[] }> = []
  for (const { card, mediaIds } of cardMediaIds) {
    const fingerprints: StoredCardFingerprint[] = []
    for (const mediaId of mediaIds) {
      const fingerprint = cache.get(mediaId)
      if (fingerprint) fingerprints.push(fingerprint)
    }
    const existing = parseStoredCardFingerprints(card.image_fingerprints)
    const confirmed = parseConfirmedCardFingerprints(card.image_fingerprints)
    const desired: unknown[] = [...fingerprints, ...confirmed]
    const raw = card.image_fingerprints
    const rawMatches =
      raw == null
        ? desired.length === 0
        : Array.isArray(raw) && raw.length === desired.length
    if (rawMatches && storedFingerprintsEqual(fingerprints, existing)) {
      unchangedCount += 1
      continue
    }
    updates.push({ id: card.id, fingerprints: desired })
  }

  if (updates.length > 0) {
    console.log(`[fingerprints] 写回 ${updates.length} 张卡牌（每批 ${batchSize}）…`)
    for (const batch of chunks(updates, batchSize)) {
      await applyUpdates(pool, batch)
    }
  }

  console.log(
    `[fingerprints] 完成：卡牌 ${cards.length} 张，新计算 ${computed} 张图片，` +
      `复用 ${reusedCount} 张，更新卡牌 ${updates.length} 张，未变化 ${unchangedCount} 张` +
      (failures.size > 0 ? `，失败图片 ${failures.size} 张` : ''),
  )

  if (failures.size > 0) {
    // 原因汇总：按去掉括号补充信息后的错误文本归类，一眼看出是否同一种问题。
    const reasonCounts = new Map<string, number>()
    for (const message of failures.values()) {
      const reason = message.split('（')[0] ?? message
      reasonCounts.set(reason, (reasonCounts.get(reason) ?? 0) + 1)
    }
    console.warn('[fingerprints] 失败原因汇总：')
    for (const [reason, count] of [...reasonCounts].sort((a, b) => b[1] - a[1]).slice(0, 10)) {
      console.warn(`  ${count} × ${reason}`)
    }
  }

  process.exit(failures.size > 0 ? 1 : 0)
}

main().catch((error) => {
  console.error(error)
  process.exit(1)
})
