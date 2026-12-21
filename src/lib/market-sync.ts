import type { Payload } from 'payload'

import {
  matchCardAgainstLibrary,
  matchCardAttributesAgainstLibrary,
  type CardLibraryEntry,
  type CardMatchAttributes,
  type CardMatchResult,
} from '@/lib/card-match'
import { CARD_FINGERPRINT_VERSION, isCardImageFingerprint, type CardImageFingerprint } from '@/lib/card-image-fingerprint'
import { computePriceReferencesForCards, type PriceReferenceComputeSummary } from '@/lib/market-pricing'

export const MARKET_SYNC_SOURCE_TYPES = ['market', 'local'] as const
export const MARKET_SYNC_PRICE_TYPES = ['buyback', 'sale', 'unknown'] as const
export const MARKET_SYNC_KINDS = ['x-account', 'x-post', 'web-list', 'web-page', 'image-upload'] as const

export type MarketSyncSourceType = (typeof MARKET_SYNC_SOURCE_TYPES)[number]
export type MarketSyncPriceType = (typeof MARKET_SYNC_PRICE_TYPES)[number]

export interface MarketSyncSourceInput {
  sourceKey: string
  name: string
  sourceType: MarketSyncSourceType
  kind: string | null
  target: string | null
  region: string | null
  enabled: boolean
  notes: string | null
}

export interface MarketSyncAttributes extends CardMatchAttributes {
  era: string | null
  language: string | null
  year: number | null
  printEdition: string | null
  foil: string | null
  illustrationVersion: string | null
  packName: string | null
  artist: string | null
  currency: string
}

export interface MarketSyncObservationInput {
  idempotencyKey: string
  sourceUrl: string
  publishedAt: string | null
  imageIndex: number
  cardIndex: number
  attributes: MarketSyncAttributes
  evidence: Record<string, unknown>
  confidence: Record<string, unknown>
  attributeStatus: Record<string, unknown>
  fingerprint: CardImageFingerprint | null
}

export interface MarketSyncItemResult {
  idempotencyKey: string
  status: 'created' | 'updated'
  observationId: number
  cardId: number | null
  cardLinkSource: 'none' | 'auto' | 'manual'
  matchDecision: CardMatchResult['decision']
  matchScore: number | null
  topCardName: string | null
}

export interface MarketSyncResponse {
  ok: true
  source: { id: number; sourceKey: string; created: boolean }
  results: MarketSyncItemResult[]
  priceReferences?: PriceReferenceComputeSummary | null
}

const MAX_SYNC_ITEMS = 200
const MAX_TEXT = 4000
const MAX_URL = 2000
const MAX_KEY = 300

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value)
}

function boundedString(value: unknown, max: number): string | null {
  if (typeof value !== 'string') return null
  const trimmed = value.trim()
  if (trimmed === '') return null
  return trimmed.slice(0, max)
}

function optionalText(value: unknown): string | null {
  if (value === null || value === undefined) return null
  if (typeof value === 'number' && Number.isFinite(value)) return String(value).slice(0, MAX_TEXT)
  return boundedString(value, MAX_TEXT)
}

function optionalInteger(value: unknown, min: number, max: number): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) return null
  return parsed
}

function optionalPrice(value: unknown): number | null {
  if (value === null || value === undefined || value === '') return null
  const parsed = typeof value === 'number' ? value : Number(value)
  if (!Number.isInteger(parsed) || parsed <= 0 || parsed > 1_000_000_000) return null
  return parsed
}

function parseDateValue(value: unknown): string | null {
  if (typeof value !== 'string' || value.trim() === '') return null
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return null
  return date.toISOString()
}

function parseJsonObject(value: unknown, field: string): Record<string, unknown> | string {
  if (value === null || value === undefined) return {}
  if (!isRecord(value)) return `${field} 必须是对象`
  return value
}

export function parseMarketSyncRequest(body: unknown): {
  ok: true
  source: MarketSyncSourceInput
  items: MarketSyncObservationInput[]
} | { ok: false; error: string } {
  if (!isRecord(body)) return { ok: false, error: '请求体必须是 JSON 对象' }

  const rawSource = body.source
  if (!isRecord(rawSource)) return { ok: false, error: 'source 必须是对象' }
  const sourceKey = boundedString(rawSource.sourceKey, MAX_KEY)
  if (sourceKey === null) return { ok: false, error: 'source.sourceKey 不能为空' }
  const name = boundedString(rawSource.name, MAX_KEY)
  if (name === null) return { ok: false, error: 'source.name 不能为空' }
  const sourceType = rawSource.sourceType
  if (sourceType !== 'market' && sourceType !== 'local') {
    return { ok: false, error: 'source.sourceType 必须是 market 或 local' }
  }
  const rawKind = boundedString(rawSource.kind, 40)
  if (rawKind !== null && !MARKET_SYNC_KINDS.includes(rawKind as (typeof MARKET_SYNC_KINDS)[number])) {
    return { ok: false, error: 'source.kind 不受支持' }
  }

  const rawItems = body.items
  if (!Array.isArray(rawItems)) return { ok: false, error: 'items 必须是数组' }
  if (rawItems.length === 0) return { ok: false, error: 'items 不能为空' }
  if (rawItems.length > MAX_SYNC_ITEMS) {
    return { ok: false, error: `items 一次最多 ${MAX_SYNC_ITEMS} 条` }
  }

  const items: MarketSyncObservationInput[] = []
  const seenKeys = new Set<string>()
  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i]
    if (!isRecord(raw)) return { ok: false, error: `items[${i}] 必须是对象` }
    const idempotencyKey = boundedString(raw.idempotencyKey, MAX_KEY)
    if (idempotencyKey === null) return { ok: false, error: `items[${i}].idempotencyKey 不能为空` }
    if (seenKeys.has(idempotencyKey)) {
      return { ok: false, error: `items[${i}].idempotencyKey 重复：${idempotencyKey}` }
    }
    seenKeys.add(idempotencyKey)
    const sourceUrl = boundedString(raw.sourceUrl, MAX_URL)
    if (sourceUrl === null) return { ok: false, error: `items[${i}].sourceUrl 不能为空` }
    if (!isRecord(raw.attributes)) return { ok: false, error: `items[${i}].attributes 必须是对象` }

    const rawAttributes = raw.attributes
    const rawPriceType = rawAttributes.priceType
    let priceType: MarketSyncPriceType = 'unknown'
    if (rawPriceType !== null && rawPriceType !== undefined && rawPriceType !== '') {
      if (
        typeof rawPriceType !== 'string' ||
        !MARKET_SYNC_PRICE_TYPES.includes(rawPriceType as MarketSyncPriceType)
      ) {
        return { ok: false, error: `items[${i}].attributes.priceType 不受支持` }
      }
      priceType = rawPriceType as MarketSyncPriceType
    }

    const evidence = parseJsonObject(raw.evidence, `items[${i}].evidence`)
    if (typeof evidence === 'string') return { ok: false, error: evidence }
    const confidence = parseJsonObject(raw.confidence, `items[${i}].confidence`)
    if (typeof confidence === 'string') return { ok: false, error: confidence }
    const attributeStatus = parseJsonObject(raw.attributeStatus, `items[${i}].attributeStatus`)
    if (typeof attributeStatus === 'string') return { ok: false, error: attributeStatus }

    let fingerprint: CardImageFingerprint | null = null
    if (raw.fingerprint !== null && raw.fingerprint !== undefined) {
      if (!isCardImageFingerprint(raw.fingerprint)) {
        return { ok: false, error: `items[${i}].fingerprint 格式无效` }
      }
      if (raw.fingerprint.version !== CARD_FINGERPRINT_VERSION) {
        return { ok: false, error: `items[${i}].fingerprint.version 不受支持：${raw.fingerprint.version}` }
      }
      fingerprint = {
        version: raw.fingerprint.version,
        artPHash: raw.fingerprint.artPHash,
        artDHash: raw.fingerprint.artDHash,
        fullPHash: raw.fingerprint.fullPHash,
        palette: raw.fingerprint.palette,
      }
    }

    items.push({
      idempotencyKey,
      sourceUrl,
      publishedAt: parseDateValue(raw.publishedAt),
      imageIndex: optionalInteger(raw.imageIndex, -1, 1_000_000) ?? 0,
      cardIndex: optionalInteger(raw.cardIndex, -1, 1_000_000) ?? 0,
      attributes: {
        cardName: optionalText(rawAttributes.cardName),
        cardNameNormalized: optionalText(rawAttributes.cardNameNormalized),
        collectorNo: optionalText(rawAttributes.collectorNo),
        setCode: optionalText(rawAttributes.setCode),
        series: optionalText(rawAttributes.series),
        rarity: optionalText(rawAttributes.rarity),
        rarityNormalized: optionalText(rawAttributes.rarityNormalized),
        era: optionalText(rawAttributes.era),
        language: optionalText(rawAttributes.language),
        year: optionalInteger(rawAttributes.year, 1900, 2100),
        printEdition: optionalText(rawAttributes.printEdition),
        foil: optionalText(rawAttributes.foil),
        illustrationVersion: optionalText(rawAttributes.illustrationVersion),
        packName: optionalText(rawAttributes.packName),
        artist: optionalText(rawAttributes.artist),
        condition: optionalText(rawAttributes.condition),
        price: optionalPrice(rawAttributes.price),
        priceType,
        currency: boundedString(rawAttributes.currency, 10) ?? 'JPY',
      },
      evidence,
      confidence,
      attributeStatus,
      fingerprint,
    })
  }

  return {
    ok: true,
    source: {
      sourceKey,
      name,
      sourceType,
      kind: rawKind,
      target: optionalText(rawSource.target),
      region: optionalText(rawSource.region),
      enabled: rawSource.enabled === undefined ? true : Boolean(rawSource.enabled),
      notes: optionalText(rawSource.notes),
    },
    items,
  }
}

function relationId(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (isRecord(value) && typeof value.id === 'number') return value.id
  return null
}

export function matchMarketObservation(
  fingerprint: CardImageFingerprint | null,
  attributes: CardMatchAttributes,
  library: readonly CardLibraryEntry[],
): CardMatchResult {
  const attributeResult = matchCardAttributesAgainstLibrary(attributes, library)
  if (fingerprint !== null) {
    const visualResult = matchCardAgainstLibrary({ fingerprint, attributes }, library)
    if (visualResult.decision !== 'no_match') return visualResult
  }
  return attributeResult
}

function observationData(item: MarketSyncObservationInput) {
  const attributes = item.attributes
  return {
    sourceUrl: item.sourceUrl,
    publishedAt: item.publishedAt,
    imageIndex: item.imageIndex,
    cardIndex: item.cardIndex,
    cardName: attributes.cardName ?? null,
    cardNameNormalized: attributes.cardNameNormalized ?? null,
    collectorNo: attributes.collectorNo ?? null,
    setCode: attributes.setCode ?? null,
    series: attributes.series ?? null,
    era: attributes.era,
    rarity: attributes.rarity ?? null,
    rarityNormalized: attributes.rarityNormalized ?? attributes.rarity ?? null,
    language: attributes.language,
    year: attributes.year,
    printEdition: attributes.printEdition,
    foil: attributes.foil,
    illustrationVersion: attributes.illustrationVersion,
    packName: attributes.packName,
    artist: attributes.artist,
    condition: attributes.condition ?? null,
    price: attributes.price ?? null,
    priceType: attributes.priceType ?? 'unknown',
    currency: attributes.currency,
    evidence: item.evidence,
    confidence: item.confidence,
    attributeStatus: item.attributeStatus,
    sourceFingerprint: item.fingerprint,
  }
}

export async function syncMarketObservations(
  payload: Payload,
  source: MarketSyncSourceInput,
  items: readonly MarketSyncObservationInput[],
  library: readonly CardLibraryEntry[],
): Promise<MarketSyncResponse> {
  const existingSource = await payload.find({
    collection: 'market-sources',
    where: { sourceKey: { equals: source.sourceKey } },
    limit: 1,
    depth: 0,
    overrideAccess: true,
  })

  const sourceData = {
    sourceKey: source.sourceKey,
    name: source.name,
    sourceType: source.sourceType,
    kind: source.kind,
    target: source.target,
    region: source.region,
    enabled: source.enabled,
    notes: source.notes,
  }

  const sourceDoc = existingSource.docs[0]
    ? await payload.update({
        collection: 'market-sources',
        id: existingSource.docs[0].id,
        data: sourceData as never,
        depth: 0,
        overrideAccess: true,
      })
    : await payload.create({
        collection: 'market-sources',
        data: sourceData as never,
        depth: 0,
        overrideAccess: true,
      })

  const sourceId = sourceDoc.id
  const sourceCreated = !existingSource.docs[0]

  const existingByKey = new Map<string, Record<string, unknown>>()
  const keys = items.map((item) => item.idempotencyKey)
  const existing = await payload.find({
    collection: 'market-observations',
    where: { idempotencyKey: { in: keys } },
    limit: keys.length,
    pagination: false,
    depth: 0,
    overrideAccess: true,
  })
  for (const doc of existing.docs) {
    const record = doc as unknown as Record<string, unknown>
    if (typeof record.idempotencyKey === 'string') existingByKey.set(record.idempotencyKey, record)
  }

  const now = new Date().toISOString()
  const results: MarketSyncItemResult[] = []
  const affectedCardIds = new Set<number>()

  for (const item of items) {
    const existingDoc = existingByKey.get(item.idempotencyKey)
    const previousCardId = existingDoc ? relationId(existingDoc.card) : null
    if (previousCardId !== null) affectedCardIds.add(previousCardId)
    const manualCardId =
      existingDoc && existingDoc.cardLinkSource === 'manual' ? relationId(existingDoc.card) : null
    const result = matchMarketObservation(item.fingerprint, item.attributes, library)

    let cardId: number | null = null
    let cardLinkSource: 'none' | 'auto' | 'manual' = 'none'
    if (manualCardId !== null) {
      cardId = manualCardId
      cardLinkSource = 'manual'
    } else if (result.decision === 'auto_match' && result.top) {
      cardId = result.top.card.id
      cardLinkSource = 'auto'
    }

    const data = {
      ...observationData(item),
      source: sourceId,
      sourceType: source.sourceType,
      card: cardId,
      cardLinkSource,
      matchDecision: result.decision,
      matchScore: result.top?.score ?? null,
      matchMargin: result.margin,
      matchCandidates: result.candidates,
      matchedAt: now,
      syncedAt: now,
    }

    let observationId: number
    if (existingDoc && typeof existingDoc.id === 'number') {
      await payload.update({
        collection: 'market-observations',
        id: existingDoc.id,
        data: data as never,
        depth: 0,
        overrideAccess: true,
        context: { marketSync: true },
      })
      observationId = existingDoc.id
    } else {
      const created = await payload.create({
        collection: 'market-observations',
        data: { idempotencyKey: item.idempotencyKey, ...data } as never,
        depth: 0,
        overrideAccess: true,
        context: { marketSync: true },
      })
      observationId = created.id
    }

    results.push({
      idempotencyKey: item.idempotencyKey,
      status: existingDoc ? 'updated' : 'created',
      observationId,
      cardId,
      cardLinkSource,
      matchDecision: result.decision,
      matchScore: result.top?.score ?? null,
      topCardName: result.top?.card.name ?? null,
    })
    if (cardId !== null) affectedCardIds.add(cardId)
  }

  let priceReferences: PriceReferenceComputeSummary | null = null
  if (affectedCardIds.size > 0) {
    try {
      priceReferences = await computePriceReferencesForCards(payload, {
        cardIds: [...affectedCardIds],
      })
    } catch (error) {
      // 参考价计算失败不应导致采集端同步失败；记录日志后由后续重算补齐。
      payload.logger.error(
        `[market-sync] 参考价重算失败: ${error instanceof Error ? error.message : String(error)}`,
      )
    }
  }

  return {
    ok: true,
    source: { id: sourceId, sourceKey: source.sourceKey, created: sourceCreated },
    results,
    priceReferences,
  }
}
