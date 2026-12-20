'use client'

/**
 * 卡牌列表的图片缩略图单元格。
 *
 * 列表接口以 depth 0 返回关系字段，`rowData.images` 里只有 media ID，所以这里
 * 按需批量拉取 media 的缩略图地址（同一批单元格的请求合并成一次 REST 查询，
 * 结果在模块内缓存，翻页 / 排序不重复请求）。
 *
 * 缩略图右上角的红点表示这张图还没有对应的指纹（例如指纹同步时解析失败），
 * 点缩略图可以在新标签页打开原图，方便排查问题图片。
 */

import { ImageOff } from 'lucide-react'
import type { DefaultCellComponentProps } from 'payload'
import React, { useEffect, useMemo, useState } from 'react'

import { useAdminT } from '@/lib/admin/i18n/use-admin-t'

interface MediaThumb {
  url: string | null
  alt: string
}

interface MediaDoc {
  id?: number | string
  url?: string | null
  alt?: string | null
  filename?: string | null
  sizes?: { thumb?: { url?: string | null } | null } | null
}

const MAX_VISIBLE = 3
const BATCH_SIZE = 100

const thumbCache = new Map<number, MediaThumb | null>()
let pendingIds = new Set<number>()
let pendingWaiters: Array<() => void> = []
let flushTimer: ReturnType<typeof setTimeout> | null = null

function chunk<T>(items: readonly T[], size: number): T[][] {
  const result: T[][] = []
  for (let index = 0; index < items.length; index += size) {
    result.push(items.slice(index, index + size))
  }
  return result
}

async function fetchThumbs(ids: number[]): Promise<void> {
  for (const batch of chunk(ids, BATCH_SIZE)) {
    try {
      const params = new URLSearchParams({ depth: '0', limit: String(batch.length) })
      batch.forEach((id, index) => params.append(`where[id][in][${index}]`, String(id)))
      const res = await fetch(`/api/media?${params.toString()}`, { credentials: 'include' })
      if (!res.ok) continue
      const json = (await res.json()) as { docs?: MediaDoc[] }
      const seen = new Set<number>()
      for (const doc of json.docs ?? []) {
        const id = Number(doc.id)
        if (!Number.isFinite(id)) continue
        seen.add(id)
        thumbCache.set(id, {
          url: doc.sizes?.thumb?.url ?? doc.url ?? null,
          // 列表里不再显示图片名称文字，把它作为图片的 alt；alt 为空时退回文件名。
          alt: doc.alt?.trim() || doc.filename?.trim() || '',
        })
      }
      // 记录已删除或不可见时缓存 null，避免每次渲染都重复请求。
      for (const id of batch) {
        if (!seen.has(id)) thumbCache.set(id, null)
      }
    } catch {
      // 网络异常时不写缓存，下一次挂载会重试。
    }
  }
}

function requestThumbs(ids: number[]): Promise<void> {
  const missing = ids.filter((id) => !thumbCache.has(id))
  if (missing.length === 0) return Promise.resolve()
  for (const id of missing) pendingIds.add(id)
  return new Promise<void>((resolve) => {
    pendingWaiters.push(resolve)
    if (flushTimer != null) return
    flushTimer = setTimeout(() => {
      flushTimer = null
      const batch = [...pendingIds]
      pendingIds = new Set()
      const waiters = pendingWaiters
      pendingWaiters = []
      void fetchThumbs(batch).finally(() => {
        for (const done of waiters) done()
      })
    }, 0)
  })
}

function extractIds(value: unknown): number[] {
  if (!Array.isArray(value)) return []
  const ids: number[] = []
  for (const entry of value) {
    if (typeof entry === 'number' && Number.isFinite(entry)) {
      ids.push(entry)
    } else if (typeof entry === 'string' && /^\d+$/.test(entry)) {
      ids.push(Number(entry))
    } else if (entry && typeof entry === 'object' && 'id' in entry) {
      const id = (entry as { id?: unknown }).id
      if (typeof id === 'number' && Number.isFinite(id)) ids.push(id)
      else if (typeof id === 'string' && /^\d+$/.test(id)) ids.push(Number(id))
    }
  }
  return [...new Set(ids)]
}

function extractFingerprintMediaIds(value: unknown): Set<number> {
  const ids = new Set<number>()
  if (!Array.isArray(value)) return ids
  for (const entry of value) {
    if (!entry || typeof entry !== 'object') continue
    const mediaId = (entry as { mediaId?: unknown }).mediaId
    if (typeof mediaId === 'number' && Number.isFinite(mediaId)) ids.add(mediaId)
  }
  return ids
}

interface ThumbProps {
  mediaId: number
  thumb: MediaThumb | null | undefined
  loading: boolean
  missingFingerprint: boolean
  brokenLabel: string
  loadingLabel: string
  openLabel: string
  missingLabel: string
}

function Thumb({
  mediaId,
  thumb,
  loading,
  missingFingerprint,
  brokenLabel,
  loadingLabel,
  openLabel,
  missingLabel,
}: ThumbProps) {
  const [broken, setBroken] = useState(false)
  const url = thumb?.url ?? null
  const title = missingFingerprint ? `${openLabel} · ${missingLabel}` : openLabel
  const stateClass = missingFingerprint ? ' admin-cardimagecell__thumb--missing' : ''

  if (url && !broken) {
    return (
      <a
        aria-label={title}
        className={`admin-cardimagecell__thumb${stateClass}`}
        href={url}
        rel="noreferrer"
        target="_blank"
        title={title}
      >
        {/* 媒体经过 302 跳到 B2，next/image 无法优化，必须用原生 img。 */}
        <img
          alt={thumb?.alt || `media #${mediaId}`}
          className="admin-cardimagecell__img"
          draggable={false}
          loading="lazy"
          onError={() => setBroken(true)}
          src={url}
        />
        {missingFingerprint ? <span aria-hidden className="admin-cardimagecell__missing" /> : null}
      </a>
    )
  }

  return (
    <span
      aria-label={loading ? loadingLabel : brokenLabel}
      className={`admin-cardimagecell__thumb admin-cardimagecell__thumb--broken${stateClass}`}
      title={loading ? loadingLabel : brokenLabel}
    >
      {loading ? (
        <span aria-hidden className="admin-cardimagecell__placeholder" />
      ) : (
        <ImageOff aria-hidden className="admin-cardimagecell__broken-icon" />
      )}
      {missingFingerprint && !loading ? (
        <span aria-hidden className="admin-cardimagecell__missing" />
      ) : null}
    </span>
  )
}

export function CardImageCell({ rowData }: DefaultCellComponentProps) {
  const t = useAdminT()
  const record = rowData as { images?: unknown; imageFingerprints?: unknown } | undefined
  const rawImages = record?.images
  const imageIds = useMemo(() => extractIds(rawImages), [rawImages])
  const fingerprintedIds = useMemo(
    () => extractFingerprintMediaIds(record?.imageFingerprints),
    [record?.imageFingerprints],
  )
  const [resolved, setResolved] = useState(() =>
    imageIds.every((id) => thumbCache.has(id)),
  )

  const imagesKey = imageIds.join(',')

  useEffect(() => {
    if (imageIds.length === 0) return
    if (imageIds.every((id) => thumbCache.has(id))) {
      setResolved(true)
      return
    }
    let cancelled = false
    setResolved(false)
    void requestThumbs(imageIds).then(() => {
      if (!cancelled) setResolved(true)
    })
    return () => {
      cancelled = true
    }
    // imageIds 由 imagesKey 唯一确定，避免 rowData 每次换对象都重新请求。
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [imagesKey])

  if (imageIds.length === 0) {
    return (
      <span className="admin-cardimagecell admin-cardimagecell--empty" title={t('cardImage.none')}>
        —
      </span>
    )
  }

  const visible = imageIds.slice(0, MAX_VISIBLE)
  const hiddenCount = imageIds.length - visible.length

  return (
    <span className="admin-cardimagecell">
      {visible.map((mediaId) => {
        const cached = thumbCache.has(mediaId)
        return (
          <Thumb
            brokenLabel={t('cardImage.loadFailed')}
            key={mediaId}
            loading={!cached && !resolved}
            loadingLabel={t('cardImage.loading')}
            mediaId={mediaId}
            missingFingerprint={!fingerprintedIds.has(mediaId)}
            missingLabel={t('cardImage.missingFingerprint')}
            openLabel={t('cardImage.open')}
            thumb={thumbCache.get(mediaId)}
          />
        )
      })}
      {hiddenCount > 0 ? (
        <span
          className="admin-cardimagecell__more"
          title={t('cardImage.more', { count: hiddenCount })}
        >
          +{hiddenCount}
        </span>
      ) : null}
    </span>
  )
}
