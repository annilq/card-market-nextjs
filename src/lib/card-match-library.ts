import { getPayloadClient } from '@/lib/payload'
import { resolveCardMatchImageUrl, type CardLibraryEntry, type CardMatchCandidate } from '@/lib/card-match'
import { isCardImageFingerprint, type CardImageFingerprint } from '@/lib/card-image-fingerprint'
import {
  buildConfirmedAttributeBindings,
  type CardAttributeMarkerFingerprint,
  type CardConfirmedAttributeBinding,
} from '@/lib/card-attribute-fingerprint'
import {
  loadConfirmedAttributeBindings,
  saveConfirmedAttributeBindings,
} from '@/lib/card-attribute-fingerprint-store'
import {
  addConfirmedCardFingerprint,
  removeConfirmedCardFingerprint,
} from '@/lib/card-confirmed-fingerprints'

interface PgPool {
  query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }>
}

interface CardLibraryRow {
  id: number
  name: string
  code: string | null
  price: string | number | null
  image_fingerprints: unknown
  ip_name: string | null
  series_name: string | null
  sub_series_name: string | null
  rarity_name: string | null
  card_status_name: string | null
  media_card_url: string | null
  media_url: string | null
}

interface RawLibraryEntry extends Omit<CardLibraryEntry, 'imageUrl'> {
  imagePath: string | null
}

interface RawLibraryData {
  entries: RawLibraryEntry[]
  bindings: CardConfirmedAttributeBinding[]
}

interface CacheState extends RawLibraryData {
  expiresAt: number
}

const DEFAULT_TTL_MS = 60_000

function positiveIntEnv(name: string, fallback: number): number {
  const raw = process.env[name]
  if (raw == null || raw.trim() === '') return fallback
  const value = Number(raw)
  return Number.isInteger(value) && value > 0 ? value : fallback
}

function getPool(payload: Awaited<ReturnType<typeof getPayloadClient>>): PgPool {
  const pool = (payload.db as unknown as { pool?: PgPool }).pool
  if (!pool?.query) throw new Error('当前数据库适配器未提供 pool，无法加载卡牌匹配库')
  return pool
}

function parsePrice(value: string | number | null): number | null {
  if (typeof value === 'number') return Number.isFinite(value) ? value : null
  if (typeof value !== 'string' || value.trim() === '') return null
  const parsed = Number(value)
  return Number.isFinite(parsed) ? parsed : null
}

function parseFingerprints(value: unknown): CardImageFingerprint[] {
  if (!Array.isArray(value)) return []
  const result: CardImageFingerprint[] = []
  for (const entry of value) {
    if (!isCardImageFingerprint(entry)) continue
    result.push({
      version: entry.version,
      artPHash: entry.artPHash,
      artDHash: entry.artDHash,
      fullPHash: entry.fullPHash,
      palette: entry.palette,
    })
  }
  return result
}

async function fetchLibrary(): Promise<RawLibraryData> {
  const payload = await getPayloadClient()
  const pool = getPool(payload)
  const result = (await pool.query(
    `SELECT
       c.id,
       c.name,
       c.code,
       c.price,
       c.image_fingerprints,
       i.name AS ip_name,
       s.name AS series_name,
       ss.name AS sub_series_name,
       r.name AS rarity_name,
       cs.name AS card_status_name,
       m.sizes_card_url AS media_card_url,
       m.url AS media_url
     FROM cards c
     LEFT JOIN ips i ON i.id = c.ip_id
     LEFT JOIN series s ON s.id = c.series_id
     LEFT JOIN sub_series ss ON ss.id = c.sub_series_id
     LEFT JOIN rarities r ON r.id = c.rarity_id
     LEFT JOIN card_statuses cs ON cs.id = c.card_status_id
     LEFT JOIN LATERAL (
       SELECT rel.media_id
       FROM cards_rels rel
       WHERE rel.parent_id = c.id
         AND rel.path = 'images'
         AND rel.media_id IS NOT NULL
       ORDER BY rel.order NULLS LAST, rel.id
       LIMIT 1
     ) first_image ON TRUE
     LEFT JOIN media m ON m.id = first_image.media_id
     ORDER BY c.id`,
  )) as { rows: CardLibraryRow[] }

  const bindings = await loadConfirmedAttributeBindings(pool)
  return {
    entries: result.rows.map((row) => ({
      id: row.id,
      name: row.name,
      code: row.code,
      price: parsePrice(row.price),
      ipName: row.ip_name,
      seriesName: row.series_name,
      subSeriesName: row.sub_series_name,
      rarityName: row.rarity_name,
      cardStatusName: row.card_status_name,
      fingerprints: parseFingerprints(row.image_fingerprints),
      imagePath: row.media_card_url ?? row.media_url ?? null,
    })),
    bindings,
  }
}

const globalForLibrary = globalThis as unknown as {
  __cardMatchLibraryCache?: CacheState
  __cardMatchLibraryInflight?: Promise<RawLibraryData> | null
  __cardMatchLibraryGeneration?: number
}

function cacheState(): CacheState | undefined {
  return globalForLibrary.__cardMatchLibraryCache
}

function generation(): number {
  globalForLibrary.__cardMatchLibraryGeneration ??= 0
  return globalForLibrary.__cardMatchLibraryGeneration
}

export function invalidateCardMatchLibraryCache(): void {
  globalForLibrary.__cardMatchLibraryGeneration = generation() + 1
  globalForLibrary.__cardMatchLibraryCache = undefined
  globalForLibrary.__cardMatchLibraryInflight = null
}

async function loadRawLibrary(): Promise<RawLibraryData> {
  const now = Date.now()
  const cached = cacheState()
  if (cached && cached.expiresAt > now) {
    return { entries: cached.entries, bindings: cached.bindings }
  }
  if (globalForLibrary.__cardMatchLibraryInflight) return globalForLibrary.__cardMatchLibraryInflight

  const startedAtGeneration = generation()
  const promise = fetchLibrary()
    .then((data) => {
      if (generation() === startedAtGeneration) {
        globalForLibrary.__cardMatchLibraryCache = {
          entries: data.entries,
          bindings: data.bindings,
          expiresAt: Date.now() + positiveIntEnv('CARD_MATCH_LIBRARY_TTL_MS', DEFAULT_TTL_MS),
        }
      }
      return data
    })
    .finally(() => {
      if (globalForLibrary.__cardMatchLibraryInflight === promise) {
        globalForLibrary.__cardMatchLibraryInflight = null
      }
    })

  globalForLibrary.__cardMatchLibraryInflight = promise
  return promise
}

function toLibraryEntries(
  entries: readonly RawLibraryEntry[],
  requestUrl: string,
): CardLibraryEntry[] {
  return entries.map((entry) => ({
    id: entry.id,
    name: entry.name,
    code: entry.code,
    price: entry.price,
    ipName: entry.ipName,
    seriesName: entry.seriesName,
    subSeriesName: entry.subSeriesName,
    rarityName: entry.rarityName,
    cardStatusName: entry.cardStatusName,
    fingerprints: entry.fingerprints,
    imageUrl: resolveCardMatchImageUrl(entry.imagePath, requestUrl),
  }))
}

export async function loadCardMatchLibraryData(requestUrl: string): Promise<{
  library: CardLibraryEntry[]
  attributeBindings: CardConfirmedAttributeBinding[]
}> {
  const data = await loadRawLibrary()
  return {
    library: toLibraryEntries(data.entries, requestUrl),
    attributeBindings: data.bindings,
  }
}

export async function loadCardMatchLibrary(requestUrl: string): Promise<CardLibraryEntry[]> {
  const { library } = await loadCardMatchLibraryData(requestUrl)
  return library
}

export interface CardMatchConfirmResult {
  card: CardMatchCandidate['card']
  added: boolean
  replacedCardIds: number[]
  boundAttributes: number
}

interface ConfirmedCandidateRow {
  id: number
  image_fingerprints: unknown
}

async function fetchCardLibraryRow(pool: PgPool, cardId: number): Promise<CardLibraryRow | null> {
  const result = (await pool.query(
    `SELECT
       c.id,
       c.name,
       c.code,
       c.price,
       c.image_fingerprints,
       i.name AS ip_name,
       s.name AS series_name,
       ss.name AS sub_series_name,
       r.name AS rarity_name,
       cs.name AS card_status_name,
       m.sizes_card_url AS media_card_url,
       m.url AS media_url
     FROM cards c
     LEFT JOIN ips i ON i.id = c.ip_id
     LEFT JOIN series s ON s.id = c.series_id
     LEFT JOIN sub_series ss ON ss.id = c.sub_series_id
     LEFT JOIN rarities r ON r.id = c.rarity_id
     LEFT JOIN card_statuses cs ON cs.id = c.card_status_id
     LEFT JOIN LATERAL (
       SELECT rel.media_id
       FROM cards_rels rel
       WHERE rel.parent_id = c.id
         AND rel.path = 'images'
         AND rel.media_id IS NOT NULL
       ORDER BY rel.order NULLS LAST, rel.id
       LIMIT 1
     ) first_image ON TRUE
     LEFT JOIN media m ON m.id = first_image.media_id
     WHERE c.id = $1`,
    [cardId],
  )) as { rows: CardLibraryRow[] }
  return result.rows[0] ?? null
}

/**
 * 审核确认：把草稿卡面指纹写入卡牌 image_fingerprints，后续匹配即可直接命中该卡。
 * 如果草稿带有卡牌下方标识（PSA / 未開封 / 系列等），把标识指纹与目标卡牌当前属性 key/value
 * 写入全局映射表（不绑定具体卡牌），后续遇到同一标识指纹时可直接查出条件追加到匹配筛选中。
 * 同一图片指纹是唯一关联：若此前确认到其它卡牌，会先移除那些 confirmed 指纹项。
 */
export async function confirmCardFingerprint(
  cardId: number,
  fingerprint: CardImageFingerprint,
  requestUrl: string,
  attributeMarkers: readonly CardAttributeMarkerFingerprint[] = [],
): Promise<CardMatchConfirmResult | null> {
  const payload = await getPayloadClient()
  const pool = getPool(payload)
  const row = await fetchCardLibraryRow(pool, cardId)
  if (!row) return null
  const attributeBindings = buildConfirmedAttributeBindings(attributeMarkers, {
    ip: row.ip_name,
    series: row.series_name,
    subSeries: row.sub_series_name,
    rarity: row.rarity_name,
    cardStatus: row.card_status_name,
  })

  const replacedCardIds: number[] = []
  const others = (await pool.query(
    `SELECT id, image_fingerprints
     FROM cards
     WHERE id <> $1
       AND image_fingerprints IS NOT NULL
       AND jsonb_typeof(image_fingerprints) = 'array'
       AND EXISTS (
         SELECT 1
         FROM jsonb_array_elements(image_fingerprints) AS entry
         WHERE entry->>'source' = 'confirmed'
       )`,
    [cardId],
  )) as { rows: ConfirmedCandidateRow[] }
  for (const other of others.rows) {
    const removed = removeConfirmedCardFingerprint(other.image_fingerprints, fingerprint)
    if (!removed.removed) continue
    await pool.query(
      'UPDATE cards SET image_fingerprints = $2::jsonb, updated_at = NOW() WHERE id = $1',
      [other.id, JSON.stringify(removed.fingerprints)],
    )
    replacedCardIds.push(other.id)
  }

  if (attributeBindings.length > 0) {
    await saveConfirmedAttributeBindings(pool, attributeBindings)
  }

  const added = addConfirmedCardFingerprint(row.image_fingerprints, fingerprint)
  if (added.added) {
    await pool.query(
      'UPDATE cards SET image_fingerprints = $2::jsonb, updated_at = NOW() WHERE id = $1',
      [cardId, JSON.stringify(added.fingerprints)],
    )
  }
  if (
    added.added ||
    replacedCardIds.length > 0 ||
    attributeBindings.length > 0
  ) {
    invalidateCardMatchLibraryCache()
  }

  return {
    card: {
      id: row.id,
      name: row.name,
      code: row.code,
      price: parsePrice(row.price),
      imageUrl: resolveCardMatchImageUrl(row.media_card_url ?? row.media_url ?? null, requestUrl),
      ipName: row.ip_name,
      seriesName: row.series_name,
      rarityName: row.rarity_name,
      cardStatusName: row.card_status_name,
      subSeriesName: row.sub_series_name,
    },
    added: added.added,
    replacedCardIds,
    boundAttributes: attributeBindings.length,
  }
}
