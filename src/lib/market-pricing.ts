import type { Payload, Where } from 'payload'

import { invalidateCardMarketSummaryCache } from '@/lib/card-market-summary'
import {
  evaluateFluctuation,
  computePriceRule,
  isValidPrice,
  marketDateKey,
  PRICING_PRICE_TYPES,
  readPriceRuleConfig,
  type FluctuationLevel,
  type PriceRuleHit,
  type PricingPriceType,
  type BuyMark,
} from '@/lib/price-reference'

interface ObservationRecord {
  id: number
  card?: unknown
  sourceType?: unknown
  price?: unknown
  priceType?: unknown
  publishedAt?: unknown
  syncedAt?: unknown
  createdAt?: unknown
}

interface PriceReferenceRecord {
  id: number
  card?: unknown
  date?: unknown
  priceType?: unknown
  referencePrice?: unknown
  status?: unknown
}

interface PriceGroup {
  cardId: number
  date: string
  priceType: PricingPriceType
  marketPrices: number[]
  localPrices: number[]
}

export interface ComputePriceReferencesOptions {
  cardIds?: readonly number[]
  date?: string
  priceType?: PricingPriceType
  env?: Record<string, string | undefined>
}

export interface PriceReferenceComputeSummary {
  cardCount: number
  groupCount: number
  created: number
  updated: number
  skippedReviewed: number
  deleted: number
}

function relationId(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'number') {
    return (value as { id: number }).id
  }
  return null
}

function isPricingPriceType(value: unknown): value is PricingPriceType {
  return typeof value === 'string' && (PRICING_PRICE_TYPES as readonly string[]).includes(value)
}

function toNumber(value: unknown): number | null {
  if (typeof value === 'number' && Number.isFinite(value)) return value
  if (typeof value === 'string' && value.trim() !== '') {
    const parsed = Number(value)
    if (Number.isFinite(parsed)) return parsed
  }
  return null
}

function groupKey(cardId: number, date: string, priceType: string): string {
  return `${cardId}|${date}|${priceType}`
}

function observationDate(record: ObservationRecord): string {
  const candidates = [record.publishedAt, record.syncedAt, record.createdAt]
  for (const candidate of candidates) {
    const date = marketDateKey(candidate as string | Date | null | undefined)
    if (date !== '') return date
  }
  return marketDateKey(new Date())
}

function collectGroups(
  observations: readonly ObservationRecord[],
  options: ComputePriceReferencesOptions,
): Map<string, PriceGroup> {
  const groups = new Map<string, PriceGroup>()
  for (const observation of observations) {
    const cardId = relationId(observation.card)
    if (cardId === null) continue
    const price = toNumber(observation.price)
    if (!isValidPrice(price)) continue
    const sourceType = observation.sourceType
    if (sourceType !== 'market' && sourceType !== 'local') continue
    if (!isPricingPriceType(observation.priceType)) continue
    if (options.priceType && observation.priceType !== options.priceType) continue
    const date = options.date ?? observationDate(observation)
    if (date === '') continue
    if (options.date && observationDate(observation) !== options.date) continue
    const key = groupKey(cardId, date, observation.priceType)
    let group = groups.get(key)
    if (!group) {
      group = { cardId, date, priceType: observation.priceType, marketPrices: [], localPrices: [] }
      groups.set(key, group)
    }
    if (sourceType === 'market') group.marketPrices.push(price)
    else group.localPrices.push(price)
  }
  return groups
}

export async function computePriceReferencesForCards(
  payload: Payload,
  options: ComputePriceReferencesOptions = {},
): Promise<PriceReferenceComputeSummary> {
  const cardIds = options.cardIds
    ? Array.from(new Set(options.cardIds.filter((id) => Number.isInteger(id) && id > 0)))
    : undefined
  const summary: PriceReferenceComputeSummary = {
    cardCount: cardIds ? cardIds.length : 0,
    groupCount: 0,
    created: 0,
    updated: 0,
    skippedReviewed: 0,
    deleted: 0,
  }
  if (cardIds && cardIds.length === 0) return summary

  const observationWhere: Where[] = []
  if (cardIds) observationWhere.push({ card: { in: cardIds } })
  if (options.priceType) observationWhere.push({ priceType: { equals: options.priceType } })
  const observationsResult = await payload.find({
    collection: 'market-observations',
    where: observationWhere.length > 0 ? { and: observationWhere } : undefined,
    pagination: false,
    depth: 0,
    overrideAccess: true,
  })
  const observations = observationsResult.docs as unknown as ObservationRecord[]
  const groups = collectGroups(observations, options)
  summary.groupCount = groups.size

  const referenceWhere: Where[] = []
  if (cardIds) referenceWhere.push({ card: { in: cardIds } })
  if (options.priceType) referenceWhere.push({ priceType: { equals: options.priceType } })
  const existingResult = await payload.find({
    collection: 'price-references',
    where: referenceWhere.length > 0 ? { and: referenceWhere } : undefined,
    pagination: false,
    depth: 0,
    overrideAccess: true,
  })
  const existingDocs = existingResult.docs as unknown as PriceReferenceRecord[]
  const existingByKey = new Map<string, PriceReferenceRecord>()
  for (const doc of existingDocs) {
    const cardId = relationId(doc.card)
    const date = typeof doc.date === 'string' ? doc.date : ''
    if (cardId === null || date === '' || !isPricingPriceType(doc.priceType)) continue
    existingByKey.set(groupKey(cardId, date, doc.priceType), doc)
  }

  const inDeletionScope = (doc: PriceReferenceRecord): boolean => {
    if (options.date && doc.date !== options.date) return false
    if (options.priceType && doc.priceType !== options.priceType) return false
    if (cardIds) {
      const cardId = relationId(doc.card)
      if (cardId === null || !cardIds.includes(cardId)) return false
    }
    return true
  }

  // 历史参考价：被审核过的快照、仍会保留的待审核快照都算有效历史；
  // 已经失效且将被删除的待审核快照不参与上一参考价。
  const history = new Map<string, Array<{ date: string; referencePrice: number }>>()
  for (const doc of existingDocs) {
    const cardId = relationId(doc.card)
    const date = typeof doc.date === 'string' ? doc.date : ''
    if (cardId === null || date === '' || !isPricingPriceType(doc.priceType)) continue
    const key = groupKey(cardId, date, doc.priceType)
    if (doc.status === 'pending' && !groups.has(key) && inDeletionScope(doc)) continue
    const referencePrice = toNumber(doc.referencePrice)
    if (!isValidPrice(referencePrice)) continue
    const historyKey = `${cardId}|${doc.priceType}`
    const list = history.get(historyKey) ?? []
    list.push({ date, referencePrice })
    history.set(historyKey, list)
  }
  for (const list of history.values()) {
    list.sort((a, b) => a.date.localeCompare(b.date))
  }

  const config = readPriceRuleConfig(options.env ?? process.env)
  const sortedGroups = [...groups.entries()].sort(([keyA, groupA], [keyB, groupB]) => {
    if (groupA.cardId !== groupB.cardId) return groupA.cardId - groupB.cardId
    if (groupA.date !== groupB.date) return groupA.date.localeCompare(groupB.date)
    return keyA.localeCompare(keyB)
  })

  for (const [key, group] of sortedGroups) {
    const outcome = computePriceRule({
      marketPrices: group.marketPrices,
      localPrices: group.localPrices,
      r2MaxGap: config.r2MaxGap,
    })
    if (outcome.referencePrice === null) continue

    const existing = existingByKey.get(key)
    if (existing && (existing.status === 'approved' || existing.status === 'ignored')) {
      summary.skippedReviewed += 1
      continue
    }

    const historyKey = `${group.cardId}|${group.priceType}`
    const historyList = history.get(historyKey) ?? []
    let previousReferencePrice: number | null = null
    for (const entry of historyList) {
      if (entry.date < group.date) previousReferencePrice = entry.referencePrice
    }
    const fluctuation = evaluateFluctuation(
      outcome.referencePrice,
      previousReferencePrice,
      config.fluctuationThreshold,
    )

    const data = {
      card: group.cardId,
      date: group.date,
      priceType: group.priceType,
      marketPrice: outcome.marketPrice,
      localPrice: outcome.localPrice,
      marketCount: outcome.marketCount,
      localCount: outcome.localCount,
      referencePrice: outcome.referencePrice,
      suggestedBuyMark: outcome.suggestedBuyMark as BuyMark | null,
      ruleHit: outcome.ruleHit as PriceRuleHit | null,
      requiresConfirmation: outcome.requiresConfirmation,
      fluctuationRate: fluctuation.rate,
      fluctuationLevel: fluctuation.level as FluctuationLevel,
      previousReferencePrice,
    }

    if (existing) {
      await payload.update({
        collection: 'price-references',
        id: existing.id,
        data: data as never,
        depth: 0,
        overrideAccess: true,
      })
      summary.updated += 1
    } else {
      await payload.create({
        collection: 'price-references',
        data: { ...data, status: 'pending' } as never,
        depth: 0,
        overrideAccess: true,
      })
      summary.created += 1
    }

    const nextHistory = historyList.filter((entry) => entry.date !== group.date)
    nextHistory.push({ date: group.date, referencePrice: outcome.referencePrice })
    nextHistory.sort((a, b) => a.date.localeCompare(b.date))
    history.set(historyKey, nextHistory)
  }

  // 观测被改绑 / 删除后，原先待审核的参考价若已没有对应观测组则清理；
  // 已通过 / 已忽略的审核快照保留作历史。
  for (const [key, doc] of existingByKey) {
    if (groups.has(key)) continue
    if (doc.status !== 'pending') continue
    if (!inDeletionScope(doc)) continue
    await payload.delete({
      collection: 'price-references',
      id: doc.id,
      depth: 0,
      overrideAccess: true,
    })
    summary.deleted += 1
  }

  if (summary.created > 0 || summary.updated > 0 || summary.deleted > 0) {
    invalidateCardMarketSummaryCache(cardIds)
  }

  return summary
}
