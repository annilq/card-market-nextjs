import { timingSafeEqual } from 'node:crypto'

import { getPayloadClient } from '@/lib/payload'
import { CARD_MATCH_CANDIDATE_VISUAL_THRESHOLD, matchCardAgainstLibrary, parseCardMatchRequest, type CardLibraryEntry } from '@/lib/card-match'
import { CARD_FINGERPRINT_VERSION, isCardImageFingerprint, type CardImageFingerprint } from '@/lib/card-image-fingerprint'
import type { Card, Media } from '@/payload-types'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function authorized(request: Request): Response | null {
  const expected = process.env.CARD_MATCH_TOKEN?.trim() ?? ''
  if (expected === '') {
    return Response.json(
      { error: '卡牌匹配接口未配置 CARD_MATCH_TOKEN' },
      { status: 503 },
    )
  }
  const header = request.headers.get('authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  const a = Buffer.from(token)
  const b = Buffer.from(expected)
  const match = a.length === b.length && timingSafeEqual(a, b)
  if (!match) {
    return Response.json({ error: '未授权' }, { status: 401 })
  }
  return null
}

function toMedia(value: unknown): Media | null {
  return value && typeof value === 'object' ? (value as Media) : null
}

function toLibraryEntry(card: Card, requestUrl: string): CardLibraryEntry {
  const images = (Array.isArray(card.images) ? card.images : [])
    .map(toMedia)
    .filter((media): media is Media => media !== null)
  const firstImage = images[0] ?? null
  const relativeUrl = firstImage?.sizes?.card?.url ?? firstImage?.url ?? null
  let imageUrl: string | null = null
  if (relativeUrl) {
    try {
      imageUrl = new URL(relativeUrl, requestUrl).toString()
    } catch {
      imageUrl = relativeUrl
    }
  }
  const stored = Array.isArray(card.imageFingerprints) ? card.imageFingerprints : []
  const fingerprints = stored.filter((entry): entry is CardImageFingerprint => isCardImageFingerprint(entry))
  const ip = typeof card.ip === 'object' && card.ip !== null ? card.ip : null
  const series = typeof card.series === 'object' && card.series !== null ? card.series : null
  const rarity = typeof card.rarity === 'object' && card.rarity !== null ? card.rarity : null
  return {
    id: card.id,
    name: card.name,
    code: card.code ?? null,
    price: card.price ?? null,
    imageUrl,
    ipName: ip?.name ?? null,
    seriesName: series?.name ?? null,
    rarityName: rarity?.name ?? null,
    fingerprints: fingerprints.map((entry) => ({
      version: entry.version,
      artPHash: entry.artPHash,
      artDHash: entry.artDHash,
      fullPHash: entry.fullPHash,
      palette: entry.palette,
    })),
  }
}

async function loadLibrary(requestUrl: string): Promise<CardLibraryEntry[]> {
  const payload = await getPayloadClient()
  const result = await payload.find({
    collection: 'cards',
    depth: 1,
    pagination: false,
    overrideAccess: true,
  })
  return result.docs.map((card) => toLibraryEntry(card, requestUrl))
}

export async function GET(request: Request): Promise<Response> {
  const denied = authorized(request)
  if (denied) return denied
  const library = await loadLibrary(request.url)
  return Response.json({
    ok: true,
    algorithmVersion: CARD_FINGERPRINT_VERSION,
    visualThreshold: CARD_MATCH_CANDIDATE_VISUAL_THRESHOLD,
    cards: library.length,
    cardsWithFingerprints: library.filter((entry) => entry.fingerprints.length > 0).length,
  })
}

export async function POST(request: Request): Promise<Response> {
  const denied = authorized(request)
  if (denied) return denied
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: '请求体不是有效 JSON' }, { status: 400 })
  }
  const parsed = parseCardMatchRequest(body)
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 })

  const library = await loadLibrary(request.url)
  const results = parsed.items.map((item) => matchCardAgainstLibrary(item, library))
  return Response.json({
    algorithmVersion: CARD_FINGERPRINT_VERSION,
    library: {
      cards: library.length,
      cardsWithFingerprints: library.filter((entry) => entry.fingerprints.length > 0).length,
    },
    results,
  })
}
