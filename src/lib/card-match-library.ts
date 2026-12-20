import { getPayloadClient } from '@/lib/payload'
import type { CardLibraryEntry } from '@/lib/card-match'
import { isCardImageFingerprint, type CardImageFingerprint } from '@/lib/card-image-fingerprint'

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
  rarity_name: string | null
  media_card_url: string | null
  media_url: string | null
}

interface RawLibraryEntry extends Omit<CardLibraryEntry, 'imageUrl'> {
  imagePath: string | null
}

interface CacheState {
  entries: RawLibraryEntry[]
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

async function fetchLibrary(): Promise<RawLibraryEntry[]> {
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
       r.name AS rarity_name,
       m.sizes_card_url AS media_card_url,
       m.url AS media_url
     FROM cards c
     LEFT JOIN ips i ON i.id = c.ip_id
     LEFT JOIN series s ON s.id = c.series_id
     LEFT JOIN rarities r ON r.id = c.rarity_id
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

  return result.rows.map((row) => ({
    id: row.id,
    name: row.name,
    code: row.code,
    price: parsePrice(row.price),
    ipName: row.ip_name,
    seriesName: row.series_name,
    rarityName: row.rarity_name,
    fingerprints: parseFingerprints(row.image_fingerprints),
    imagePath: row.media_card_url ?? row.media_url ?? null,
  }))
}

const globalForLibrary = globalThis as unknown as {
  __cardMatchLibraryCache?: CacheState
  __cardMatchLibraryInflight?: Promise<RawLibraryEntry[]> | null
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

async function loadRawLibrary(): Promise<RawLibraryEntry[]> {
  const now = Date.now()
  const cached = cacheState()
  if (cached && cached.expiresAt > now) return cached.entries
  if (globalForLibrary.__cardMatchLibraryInflight) return globalForLibrary.__cardMatchLibraryInflight

  const startedAtGeneration = generation()
  const promise = fetchLibrary()
    .then((entries) => {
      if (generation() === startedAtGeneration) {
        globalForLibrary.__cardMatchLibraryCache = {
          entries,
          expiresAt: Date.now() + positiveIntEnv('CARD_MATCH_LIBRARY_TTL_MS', DEFAULT_TTL_MS),
        }
      }
      return entries
    })
    .finally(() => {
      if (globalForLibrary.__cardMatchLibraryInflight === promise) {
        globalForLibrary.__cardMatchLibraryInflight = null
      }
    })

  globalForLibrary.__cardMatchLibraryInflight = promise
  return promise
}

function resolveImageUrl(imagePath: string | null, requestUrl: string): string | null {
  if (!imagePath) return null
  try {
    return new URL(imagePath, requestUrl).toString()
  } catch {
    return imagePath
  }
}

export async function loadCardMatchLibrary(requestUrl: string): Promise<CardLibraryEntry[]> {
  const entries = await loadRawLibrary()
  return entries.map((entry) => ({
    id: entry.id,
    name: entry.name,
    code: entry.code,
    price: entry.price,
    ipName: entry.ipName,
    seriesName: entry.seriesName,
    rarityName: entry.rarityName,
    fingerprints: entry.fingerprints,
    imageUrl: resolveImageUrl(entry.imagePath, requestUrl),
  }))
}
