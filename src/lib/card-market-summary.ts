import type { Payload } from 'payload'

import type { PricingPriceType } from '@/lib/price-reference'

const PRICE_TYPES: readonly PricingPriceType[] = ['buyback', 'sale', 'unknown']
const CACHE_TTL_MS = 20_000

export interface CardMarketPriceTypeSummary {
  id: number
  priceType: string
  date: string
  marketPrice: number | null
  localPrice: number | null
  marketCount: number
  localCount: number
  referencePrice: number | null
  ruleHit: string | null
  suggestedBuyMark: string | null
  fluctuationLevel: string
  status: string
}

export interface CardMarketSummary {
  cardId: number
  priceTypes: CardMarketPriceTypeSummary[]
  latestObservedAt: string | null
  observationCount: number
}

export interface CardMarketReferenceDetail extends CardMarketPriceTypeSummary {
  requiresConfirmation: boolean
  fluctuationRate: number | null
  previousReferencePrice: number | null
  reviewedAt: string | null
  appliedPrice: number | null
  appliedIsHighValue: boolean
  appliedIsNoDeduction: boolean
}

export interface CardMarketObservationDetail {
  id: number
  price: number | null
  priceType: string
  sourceType: string
  sourceId: number | null
  sourceName: string
  sourceUrl: string
  publishedAt: string | null
  syncedAt: string | null
  cardName: string | null
  collectorNo: string | null
  setCode: string | null
  series: string | null
  rarity: string | null
  cardLinkSource: string
  matchDecision: string
}

export interface CardMarketSourceInfo {
  id: number
  name: string
  sourceType: string
}

export interface CardMarketDetail {
  references: CardMarketReferenceDetail[]
  observations: CardMarketObservationDetail[]
  sources: CardMarketSourceInfo[]
}

interface CacheState {
  cache: Map<number, { value: CardMarketSummary | null; expiresAt: number }>
  inflight: Map<number, Promise<CardMarketSummary | null>>
  generation: number
}

const globalState = globalThis as unknown as { __cardMarketSummaryState?: CacheState }

function state(): CacheState {
  if (!globalState.__cardMarketSummaryState) {
    globalState.__cardMarketSummaryState = {
      cache: new Map(),
      inflight: new Map(),
      generation: 0,
    }
  }
  return globalState.__cardMarketSummaryState
}

export function invalidateCardMarketSummaryCache(cardIds?: Iterable<number>): void {
  const current = state()
  current.generation += 1
  if (!cardIds) {
    current.cache.clear()
    current.inflight.clear()
    return
  }
  for (const cardId of cardIds) {
    current.cache.delete(cardId)
    current.inflight.delete(cardId)
  }
}

function relationId(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'number') {
    return (value as { id: number }).id
  }
  return null
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

function toText(value: unknown): string | null {
  return typeof value === 'string' && value !== '' ? value : null
}

function mapReference(doc: Record<string, unknown>): CardMarketReferenceDetail {
  return {
    id: typeof doc.id === 'number' ? doc.id : 0,
    priceType: toText(doc.priceType) ?? 'unknown',
    date: toText(doc.date) ?? '',
    marketPrice: toNumber(doc.marketPrice),
    localPrice: toNumber(doc.localPrice),
    marketCount: toNumber(doc.marketCount) ?? 0,
    localCount: toNumber(doc.localCount) ?? 0,
    referencePrice: toNumber(doc.referencePrice),
    ruleHit: toText(doc.ruleHit),
    suggestedBuyMark: toText(doc.suggestedBuyMark),
    fluctuationLevel: toText(doc.fluctuationLevel) ?? 'normal',
    status: toText(doc.status) ?? 'pending',
    requiresConfirmation: doc.requiresConfirmation === true,
    fluctuationRate: toNumber(doc.fluctuationRate),
    previousReferencePrice: toNumber(doc.previousReferencePrice),
    reviewedAt: toText(doc.reviewedAt),
    appliedPrice: toNumber(doc.appliedPrice),
    appliedIsHighValue: doc.appliedIsHighValue === true,
    appliedIsNoDeduction: doc.appliedIsNoDeduction === true,
  }
}

async function computeCardMarketSummary(payload: Payload, cardId: number): Promise<CardMarketSummary | null> {
  const [buyback, sale, unknown, latestObservation] = await Promise.all([
    ...PRICE_TYPES.map((priceType) =>
      payload.find({
        collection: 'price-references',
        where: {
          and: [{ card: { equals: cardId } }, { priceType: { equals: priceType } }],
        },
        sort: '-date',
        limit: 1,
        depth: 0,
        overrideAccess: true,
      }),
    ),
    payload.find({
      collection: 'market-observations',
      where: { card: { equals: cardId } },
      sort: '-syncedAt',
      limit: 1,
      depth: 0,
      overrideAccess: true,
    }),
  ])

  const priceTypes = [buyback, sale, unknown]
    .map((result) => result.docs[0] as unknown as Record<string, unknown> | undefined)
    .filter((doc): doc is Record<string, unknown> => doc !== undefined)
    .map((doc) => {
      const detail = mapReference(doc)
      return {
        id: detail.id,
        priceType: detail.priceType,
        date: detail.date,
        marketPrice: detail.marketPrice,
        localPrice: detail.localPrice,
        marketCount: detail.marketCount,
        localCount: detail.localCount,
        referencePrice: detail.referencePrice,
        ruleHit: detail.ruleHit,
        suggestedBuyMark: detail.suggestedBuyMark,
        fluctuationLevel: detail.fluctuationLevel,
        status: detail.status,
      }
    })

  if (priceTypes.length === 0) return null

  const latestDoc = latestObservation.docs[0] as unknown as Record<string, unknown> | undefined
  return {
    cardId,
    priceTypes,
    latestObservedAt:
      toText(latestDoc?.publishedAt) ?? toText(latestDoc?.syncedAt) ?? toText(latestDoc?.createdAt),
    observationCount: latestObservation.totalDocs,
  }
}

export function loadCardMarketSummary(
  payload: Payload,
  cardId: number,
): Promise<CardMarketSummary | null> {
  const current = state()
  const cached = current.cache.get(cardId)
  if (cached && cached.expiresAt > Date.now()) return Promise.resolve(cached.value)

  const existing = current.inflight.get(cardId)
  if (existing) return existing

  const generation = current.generation
  const promise = computeCardMarketSummary(payload, cardId)
    .then((value) => {
      if (current.generation === generation) {
        current.cache.set(cardId, { value, expiresAt: Date.now() + CACHE_TTL_MS })
      }
      return value
    })
    .catch(() => {
      // 行情摘要失败不能影响卡牌列表渲染，退化为空白列。
      return null
    })
    .finally(() => {
      if (current.inflight.get(cardId) === promise) current.inflight.delete(cardId)
    })
  current.inflight.set(cardId, promise)
  return promise
}

export async function loadCardMarketDetail(
  payload: Payload,
  cardId: number,
): Promise<CardMarketDetail> {
  const [referencesResult, observationsResult, sourcesResult] = await Promise.all([
    payload.find({
      collection: 'price-references',
      where: { card: { equals: cardId } },
      pagination: false,
      depth: 0,
      overrideAccess: true,
    }),
    payload.find({
      collection: 'market-observations',
      where: { card: { equals: cardId } },
      pagination: false,
      depth: 0,
      overrideAccess: true,
    }),
    payload.find({
      collection: 'market-sources',
      pagination: false,
      depth: 0,
      limit: 500,
      overrideAccess: true,
    }),
  ])

  const sources: CardMarketSourceInfo[] = sourcesResult.docs.map((source) => {
    const record = source as unknown as Record<string, unknown>
    return {
      id: typeof record.id === 'number' ? record.id : 0,
      name: toText(record.name) ?? `来源 #${String(record.id)}`,
      sourceType: toText(record.sourceType) ?? 'market',
    }
  })
  const sourceById = new Map(sources.map((source) => [source.id, source]))

  const references = referencesResult.docs
    .map((doc) => mapReference(doc as unknown as Record<string, unknown>))
    .sort((a, b) => a.date.localeCompare(b.date))

  const observations = observationsResult.docs
    .map((doc) => {
      const record = doc as unknown as Record<string, unknown>
      const sourceId = relationId(record.source)
      const source = sourceId !== null ? sourceById.get(sourceId) : undefined
      return {
        id: typeof record.id === 'number' ? record.id : 0,
        price: toNumber(record.price),
        priceType: toText(record.priceType) ?? 'unknown',
        sourceType: toText(record.sourceType) ?? source?.sourceType ?? 'market',
        sourceId,
        sourceName: source?.name ?? (sourceId !== null ? `来源 #${sourceId}` : '—'),
        sourceUrl: toText(record.sourceUrl) ?? '',
        publishedAt: toText(record.publishedAt),
        syncedAt: toText(record.syncedAt),
        cardName: toText(record.cardName),
        collectorNo: toText(record.collectorNo),
        setCode: toText(record.setCode),
        series: toText(record.series),
        rarity: toText(record.rarity),
        cardLinkSource: toText(record.cardLinkSource) ?? 'none',
        matchDecision: toText(record.matchDecision) ?? 'no_match',
      }
    })
    .sort((a, b) => {
      const aTime = a.publishedAt ?? a.syncedAt ?? ''
      const bTime = b.publishedAt ?? b.syncedAt ?? ''
      return bTime.localeCompare(aTime)
    })

  return { references, observations, sources }
}
