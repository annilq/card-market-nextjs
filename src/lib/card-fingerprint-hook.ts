import type { CollectionBeforeChangeHook } from 'payload'

import { parseConfirmedCardFingerprints } from './card-confirmed-fingerprints'
import {
  computeFingerprintForMedia,
  createMediaBytesReader,
  mediaIdsFromRelations,
  parseStoredCardFingerprints,
  type FingerprintMediaLike,
  type StoredCardFingerprint,
} from './card-fingerprints-server'

interface CardFingerprintDoc {
  id?: number | string
  images?: unknown
  imageFingerprints?: unknown
}

/**
 * 保存卡牌前 best-effort 补算视觉指纹：只计算新增或缺失的图片，已有指纹直接复用。
 * 在 beforeChange 阶段把结果写进本次保存的 data，避免在 afterChange 里再次
 * payload.update 同一行造成数据库锁等待。失败只记日志，不阻断后台保存。
 */
export const refreshCardFingerprints: CollectionBeforeChangeHook = async ({
  data,
  originalDoc,
  req,
}) => {
  if (!data || req.context?.skipCardFingerprint) return data
  const previous = (originalDoc ?? {}) as CardFingerprintDoc
  const current = data as CardFingerprintDoc
  try {
    const imagesValue = 'images' in data ? current.images : previous.images
    const mediaIds = mediaIdsFromRelations(imagesValue)
    const existing = parseStoredCardFingerprints(previous.imageFingerprints)
    const existingById = new Map(existing.map((entry) => [entry.mediaId, entry]))
    const missingIds = mediaIds.filter((id) => !existingById.has(id))

    if (mediaIds.length > 0 && missingIds.length === 0 && existing.length === mediaIds.length) {
      return data
    }
    if (mediaIds.length === 0 && existing.length === 0) return data

    const fresh = new Map<number, StoredCardFingerprint>()
    if (missingIds.length > 0) {
      const mediaResult = await req.payload.find({
        collection: 'media',
        where: { id: { in: missingIds } },
        depth: 0,
        pagination: false,
        overrideAccess: true,
        showHiddenFields: true,
      })
      const mediaById = new Map<number, FingerprintMediaLike>()
      for (const media of mediaResult.docs) {
        mediaById.set(media.id, media as unknown as FingerprintMediaLike)
      }
      const reader = createMediaBytesReader()
      try {
        for (const id of missingIds) {
          const media = mediaById.get(id)
          if (!media) {
            req.payload.logger.warn({ cardId: previous.id, mediaId: id }, '卡牌引用的图片不存在，跳过指纹生成')
            continue
          }
          try {
            fresh.set(id, await computeFingerprintForMedia(media, reader))
          } catch (error) {
            req.payload.logger.warn(
              { err: error, cardId: previous.id, mediaId: id },
              '卡牌图片指纹生成失败，已跳过',
            )
          }
        }
      } finally {
        reader.destroy()
      }
    }

    const fingerprints: StoredCardFingerprint[] = []
    for (const id of mediaIds) {
      const fingerprint = existingById.get(id) ?? fresh.get(id)
      if (fingerprint) fingerprints.push(fingerprint)
    }
    // 人工确认写入的指纹不属于任何 media，刷新媒体指纹时必须保留。
    const confirmed = parseConfirmedCardFingerprints(previous.imageFingerprints)
    current.imageFingerprints = [...fingerprints, ...confirmed]
  } catch (error) {
    req.payload.logger.error({ err: error, cardId: previous.id ?? current.id }, '刷新卡牌视觉指纹失败')
  }
  return data
}
