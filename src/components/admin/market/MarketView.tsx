import { Gutter } from '@payloadcms/ui'
import { DefaultTemplate } from '@payloadcms/next/templates'
import { redirect } from 'next/navigation'
import React from 'react'
import type { AdminViewServerProps, Where } from 'payload'

import type { MarketObservation, MarketSource } from '@/payload-types'
import { marketDateKey } from '@/lib/price-reference'

import { MarketObservationActions } from './MarketObservationActions'
import { PriceReferenceActions } from './PriceReferenceActions'
import { TrendChart, type TrendPoint } from './TrendChart'
import type { LinkCandidate, LinkedCardSummary, MarketObservationRow } from './types'

const PAGE_SIZE = 30

const DECISION_LABELS: Record<string, string> = {
  auto_match: '自动匹配',
  needs_review: '待复核',
  no_match: '无匹配',
  error: '匹配失败',
}
const PRICE_TYPE_LABELS: Record<string, string> = {
  buyback: '买取',
  sale: '卖价',
  unknown: '未标明',
}
const SOURCE_TYPE_LABELS: Record<string, string> = {
  market: '市场（大店）',
  local: '当地（名古屋）',
}
const LINK_SOURCE_LABELS: Record<string, string> = {
  none: '未归属',
  auto: '自动匹配',
  manual: '人工指定',
}
const RULE_LABELS: Record<string, string> = {
  R1: 'R1 基准兜底（需确认）',
  R2: 'R2 按当地价 · 不减额',
  R3_R4: 'R3+R4 跟当地价 · 高价',
  R5: 'R5 仅市场价 · 高价',
  R6: 'R6 仅当地价 · 高价',
}
const BUY_MARK_LABELS: Record<string, string> = {
  high_value: '高价买取',
  no_deduction: '不减额买取',
}
const STATUS_LABELS: Record<string, string> = {
  pending: '待审核',
  approved: '已通过',
  ignored: '已忽略',
}

type TabKey = 'matched' | 'unmatched'

interface MatchedCardInfo extends LinkedCardSummary {
  seriesName: string | null
  rarityName: string | null
  isHighValue: boolean
  isNoDeduction: boolean
  stopBuyback: boolean
}

interface ObservationDetail {
  id: number
  sourceName: string
  sourceType: string
  price: number | null
  priceType: string
  publishedAt: string | null
  sourceUrl: string
  cardLinkSource: string
  cardName: string | null
  collectorNo: string | null
}

interface MatchedReferenceRow {
  id: number
  card: MatchedCardInfo
  date: string
  priceType: string
  marketPrice: number | null
  localPrice: number | null
  marketCount: number
  localCount: number
  referencePrice: number | null
  suggestedBuyMark: string | null
  ruleHit: string | null
  requiresConfirmation: boolean
  fluctuationRate: number | null
  fluctuationLevel: string
  previousReferencePrice: number | null
  status: string
  reviewedByName: string | null
  reviewedAt: string | null
  appliedPrice: number | null
  appliedIsHighValue: boolean
  appliedIsNoDeduction: boolean
  previousPrice: number | null
  previousIsHighValue: boolean
  previousIsNoDeduction: boolean
  trend: TrendPoint[]
  observations: ObservationDetail[]
}

function param(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0]?.trim() ?? ''
  return value?.trim() ?? ''
}

function toId(value: unknown): number | null {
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

function toName(value: unknown): string | null {
  if (value && typeof value === 'object' && typeof (value as { name?: unknown }).name === 'string') {
    return (value as { name: string }).name
  }
  return null
}

function jstDateBounds(date: string): { start: string; end: string } | null {
  if (!/^\d{4}-\d{2}-\d{2}$/.test(date)) return null
  const start = new Date(`${date}T00:00:00+09:00`)
  if (Number.isNaN(start.getTime())) return null
  const end = new Date(start.getTime() + 24 * 60 * 60 * 1000)
  return { start: start.toISOString(), end: end.toISOString() }
}

function formatDateTime(value: string | null | undefined): string {
  if (!value) return '—'
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return '—'
  return new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

function formatPrice(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  return `¥${value.toLocaleString('ja-JP')}`
}

function parseCandidates(value: unknown): LinkCandidate[] {
  if (!Array.isArray(value)) return []
  const candidates: LinkCandidate[] = []
  for (const raw of value) {
    if (!raw || typeof raw !== 'object') continue
    const record = raw as Record<string, unknown>
    const card = record.card
    if (!card || typeof card !== 'object') continue
    const cardRecord = card as Record<string, unknown>
    if (typeof cardRecord.id !== 'number' || typeof cardRecord.name !== 'string') continue
    if (typeof record.score !== 'number' || !Number.isFinite(record.score)) continue
    candidates.push({
      cardId: cardRecord.id,
      name: cardRecord.name,
      code: typeof cardRecord.code === 'string' ? cardRecord.code : null,
      price: typeof cardRecord.price === 'number' ? cardRecord.price : null,
      score: record.score,
    })
  }
  return candidates.sort((a, b) => b.score - a.score)
}

function observationDate(record: Record<string, unknown>): string {
  for (const key of ['publishedAt', 'syncedAt', 'createdAt']) {
    const value = record[key]
    if (typeof value === 'string' && value !== '') {
      const date = marketDateKey(value)
      if (date !== '') return date
    }
  }
  return marketDateKey(new Date())
}

function buildQuery(
  params: Record<string, string | undefined>,
  overrides: Record<string, string | undefined> = {},
): string {
  const merged = { ...params, ...overrides }
  const search = new URLSearchParams()
  for (const [key, value] of Object.entries(merged)) {
    if (value !== undefined && value !== '') search.set(key, value)
  }
  return search.toString()
}

function buyMarkBadges(isHighValue: boolean, isNoDeduction: boolean, stopBuyback: boolean) {
  if (isHighValue) return <span className="admin-market__badge admin-market__badge--high">高价买取</span>
  if (isNoDeduction) return <span className="admin-market__badge admin-market__badge--no-deduction">不减额买取</span>
  if (stopBuyback) return <span className="admin-market__badge">停止买取</span>
  return <span className="admin-market__muted">无标记</span>
}

export async function MarketView({ initPageResult, params, searchParams, user, viewActions }: AdminViewServerProps) {
  const { permissions, req } = initPageResult
  const canReadObservations = permissions.collections?.['market-observations']?.read === true
  const canReadReferences = permissions.collections?.['price-references']?.read === true
  const canUpdateObservations = permissions.collections?.['market-observations']?.update === true
  const canUpdateReferences = permissions.collections?.['price-references']?.update === true
  const canUpdateCards = permissions.collections?.cards?.update === true
  if (!canReadObservations && !canReadReferences) {
    redirect(`${req.payload.config.routes.admin}/unauthorized`)
  }

  const { admin: adminRoute } = req.payload.config.routes
  const rawTab = param(searchParams?.tab)
  const tab: TabKey = rawTab === 'unmatched' ? 'unmatched' : 'matched'
  const q = param(searchParams?.q)
  const date = param(searchParams?.date)
  const sourceType = param(searchParams?.sourceType)
  const priceType = param(searchParams?.priceType)
  const matchDecision = param(searchParams?.matchDecision)
  const sourceFilter = param(searchParams?.source)
  const statusFilter = param(searchParams?.status)
  const rawPage = Number(param(searchParams?.page) || 1)
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1

  const sourcesResult = await req.payload.find({
    collection: 'market-sources',
    sort: 'name',
    depth: 0,
    limit: 500,
    pagination: false,
    overrideAccess: true,
  })
  const sources = sourcesResult.docs as MarketSource[]
  const sourceById = new Map<number, MarketSource>(sources.map((source) => [source.id, source]))

  let rows: MarketObservationRow[] = []
  let matchedRows: MatchedReferenceRow[] = []
  let totalDocs = 0
  let totalPages = 1
  let currentPage = page
  let effectiveDate = date

  if (tab === 'matched') {
    if (!effectiveDate) {
      const latest = await req.payload.find({
        collection: 'price-references',
        sort: '-date',
        limit: 1,
        depth: 0,
        overrideAccess: true,
      })
      const latestDate = (latest.docs[0] as { date?: unknown } | undefined)?.date
      effectiveDate = typeof latestDate === 'string' && latestDate !== '' ? latestDate : marketDateKey(new Date())
    }

    if (canReadReferences) {
      const referenceWhere: Where[] = [{ date: { equals: effectiveDate } }]
      if (priceType === 'buyback' || priceType === 'sale' || priceType === 'unknown') {
        referenceWhere.push({ priceType: { equals: priceType } })
      }
      if (statusFilter === 'pending' || statusFilter === 'approved' || statusFilter === 'ignored') {
        referenceWhere.push({ status: { equals: statusFilter } })
      }

      const referencesResult = await req.payload.find({
        collection: 'price-references',
        where: { and: referenceWhere },
        sort: ['card', 'priceType'],
        pagination: false,
        depth: 0,
        overrideAccess: false,
        req,
      })
      const references = referencesResult.docs as unknown as Array<Record<string, unknown>>
      const referenceCardIds = Array.from(
        new Set(
          references
            .map((reference) => toId(reference.card))
            .filter((id): id is number => id !== null),
        ),
      )

      const cardInfoById = new Map<number, MatchedCardInfo>()
      if (referenceCardIds.length > 0) {
        const cardsResult = await req.payload.find({
          collection: 'cards',
          where: { id: { in: referenceCardIds } },
          depth: 1,
          limit: referenceCardIds.length,
          pagination: false,
          overrideAccess: true,
        })
        for (const card of cardsResult.docs as unknown as Array<Record<string, unknown>>) {
          if (typeof card.id !== 'number') continue
          cardInfoById.set(card.id, {
            id: card.id,
            name: typeof card.name === 'string' ? card.name : `卡牌 #${card.id}`,
            code: typeof card.code === 'string' ? card.code : null,
            price: toNumber(card.price),
            seriesName: toName(card.series),
            rarityName: toName(card.rarity),
            isHighValue: card.isHighValue === true,
            isNoDeduction: card.isNoDeduction === true,
            stopBuyback: card.stopBuyback === true,
          })
        }
      }

      const keyword = q.toLowerCase()
      const filtered = references
        .map((reference) => {
          const cardId = toId(reference.card)
          const card = cardId !== null ? cardInfoById.get(cardId) : undefined
          if (!card) return null
          if (keyword) {
            const haystack = [card.name, card.code ?? '', card.seriesName ?? '', card.rarityName ?? '']
              .join(' ')
              .toLowerCase()
            if (!haystack.includes(keyword)) return null
          }
          return { reference, card }
        })
        .filter((entry): entry is { reference: Record<string, unknown>; card: MatchedCardInfo } => entry !== null)
        .sort((a, b) => {
          const byName = a.card.name.localeCompare(b.card.name, 'ja')
          if (byName !== 0) return byName
          const byCard = a.card.id - b.card.id
          if (byCard !== 0) return byCard
          return String(a.reference.priceType).localeCompare(String(b.reference.priceType))
        })

      totalDocs = filtered.length
      totalPages = Math.max(1, Math.ceil(filtered.length / PAGE_SIZE))
      currentPage = Math.min(Math.max(1, page), totalPages)
      const pageEntries = filtered.slice((currentPage - 1) * PAGE_SIZE, currentPage * PAGE_SIZE)
      const pageCardIds = Array.from(new Set(pageEntries.map((entry) => entry.card.id)))

      const trendByKey = new Map<string, TrendPoint[]>()
      if (pageCardIds.length > 0) {
        const allTrendRefs = await req.payload.find({
          collection: 'price-references',
          where: { card: { in: pageCardIds } },
          sort: 'date',
          pagination: false,
          depth: 0,
          overrideAccess: false,
          req,
        })
        for (const doc of allTrendRefs.docs as unknown as Array<Record<string, unknown>>) {
          const cardId = toId(doc.card)
          const dateValue = typeof doc.date === 'string' ? doc.date : ''
          const typeValue = typeof doc.priceType === 'string' ? doc.priceType : ''
          if (cardId === null || dateValue === '' || typeValue === '') continue
          const key = `${cardId}|${typeValue}`
          const list = trendByKey.get(key) ?? []
          list.push({
            date: dateValue,
            marketPrice: toNumber(doc.marketPrice),
            localPrice: toNumber(doc.localPrice),
            referencePrice: toNumber(doc.referencePrice),
          })
          trendByKey.set(key, list)
        }
      }

      const observationByKey = new Map<string, ObservationDetail[]>()
      if (pageCardIds.length > 0) {
        const observationsResult = await req.payload.find({
          collection: 'market-observations',
          where: { card: { in: pageCardIds } },
          pagination: false,
          depth: 0,
          overrideAccess: false,
          req,
        })
        for (const rawObservation of observationsResult.docs as unknown as Array<Record<string, unknown>>) {
          const cardId = toId(rawObservation.card)
          if (cardId === null) continue
          const obsDate = observationDate(rawObservation)
          if (obsDate !== effectiveDate) continue
          const obsPriceType = typeof rawObservation.priceType === 'string' ? rawObservation.priceType : 'unknown'
          const sourceId = toId(rawObservation.source)
          const source = sourceId !== null ? sourceById.get(sourceId) : undefined
          const key = `${cardId}|${obsDate}|${obsPriceType}`
          const list = observationByKey.get(key) ?? []
          list.push({
            id: typeof rawObservation.id === 'number' ? rawObservation.id : 0,
            sourceName: source?.name ?? (sourceId !== null ? `来源 #${sourceId}` : '—'),
            sourceType: typeof rawObservation.sourceType === 'string' ? rawObservation.sourceType : 'market',
            price: toNumber(rawObservation.price),
            priceType: obsPriceType,
            publishedAt: typeof rawObservation.publishedAt === 'string' ? rawObservation.publishedAt : null,
            sourceUrl: typeof rawObservation.sourceUrl === 'string' ? rawObservation.sourceUrl : '',
            cardLinkSource:
              typeof rawObservation.cardLinkSource === 'string' ? rawObservation.cardLinkSource : 'none',
            cardName: typeof rawObservation.cardName === 'string' ? rawObservation.cardName : null,
            collectorNo: typeof rawObservation.collectorNo === 'string' ? rawObservation.collectorNo : null,
          })
          observationByKey.set(key, list)
        }
      }

      const reviewerIds = Array.from(
        new Set(
          pageEntries
            .map((entry) => toId(entry.reference.reviewedBy))
            .filter((id): id is number => id !== null),
        ),
      )
      const reviewerById = new Map<number, string>()
      if (reviewerIds.length > 0) {
        const usersResult = await req.payload.find({
          collection: 'users',
          where: { id: { in: reviewerIds } },
          depth: 0,
          limit: reviewerIds.length,
          pagination: false,
          overrideAccess: true,
        })
        for (const reviewer of usersResult.docs) {
          const record = reviewer as unknown as Record<string, unknown>
          const label =
            (typeof record.name === 'string' && record.name) ||
            (typeof record.email === 'string' && record.email) ||
            `用户 #${reviewer.id}`
          reviewerById.set(reviewer.id, label)
        }
      }

      matchedRows = pageEntries.map(({ reference, card }) => {
        const typeValue = typeof reference.priceType === 'string' ? reference.priceType : 'unknown'
        const key = `${card.id}|${effectiveDate}|${typeValue}`
        const reviewerId = toId(reference.reviewedBy)
        const trend = (trendByKey.get(`${card.id}|${typeValue}`) ?? []).slice(-30)
        const observations = (observationByKey.get(key) ?? []).sort((a, b) => {
          const aTime = a.publishedAt ?? ''
          const bTime = b.publishedAt ?? ''
          return bTime.localeCompare(aTime)
        })
        return {
          id: typeof reference.id === 'number' ? reference.id : 0,
          card,
          date: effectiveDate ?? '',
          priceType: typeValue,
          marketPrice: toNumber(reference.marketPrice),
          localPrice: toNumber(reference.localPrice),
          marketCount: toNumber(reference.marketCount) ?? 0,
          localCount: toNumber(reference.localCount) ?? 0,
          referencePrice: toNumber(reference.referencePrice),
          suggestedBuyMark:
            typeof reference.suggestedBuyMark === 'string' ? reference.suggestedBuyMark : null,
          ruleHit: typeof reference.ruleHit === 'string' ? reference.ruleHit : null,
          requiresConfirmation: reference.requiresConfirmation === true,
          fluctuationRate: toNumber(reference.fluctuationRate),
          fluctuationLevel:
            typeof reference.fluctuationLevel === 'string' ? reference.fluctuationLevel : 'normal',
          previousReferencePrice: toNumber(reference.previousReferencePrice),
          status: typeof reference.status === 'string' ? reference.status : 'pending',
          reviewedByName: reviewerId !== null ? reviewerById.get(reviewerId) ?? `用户 #${reviewerId}` : null,
          reviewedAt: typeof reference.reviewedAt === 'string' ? reference.reviewedAt : null,
          appliedPrice: toNumber(reference.appliedPrice),
          appliedIsHighValue: reference.appliedIsHighValue === true,
          appliedIsNoDeduction: reference.appliedIsNoDeduction === true,
          previousPrice: toNumber(reference.previousPrice),
          previousIsHighValue: reference.previousIsHighValue === true,
          previousIsNoDeduction: reference.previousIsNoDeduction === true,
          trend,
          observations,
        }
      })
    } else {
      totalDocs = 0
    }
  } else {
    const conditions: Where[] = [{ card: { exists: false } }]
    if (sourceType === 'market' || sourceType === 'local') {
      conditions.push({ sourceType: { equals: sourceType } })
    }
    if (priceType === 'buyback' || priceType === 'sale' || priceType === 'unknown') {
      conditions.push({ priceType: { equals: priceType } })
    }
    if (matchDecision && matchDecision in DECISION_LABELS) {
      conditions.push({ matchDecision: { equals: matchDecision } })
    }
    if (/^\d+$/.test(sourceFilter)) {
      conditions.push({ source: { equals: Number(sourceFilter) } })
    }
    const bounds = date ? jstDateBounds(date) : null
    if (bounds) {
      conditions.push({ publishedAt: { greater_than_equal: bounds.start, less_than: bounds.end } })
    }
    if (q) {
      conditions.push({
        or: [
          { cardName: { like: q } },
          { cardNameNormalized: { like: q } },
          { collectorNo: { like: q } },
          { setCode: { like: q } },
          { series: { like: q } },
          { sourceUrl: { like: q } },
        ],
      })
    }

    const observationsResult = await req.payload.find({
      collection: 'market-observations',
      where: { and: conditions },
      sort: ['-publishedAt', '-syncedAt'],
      depth: 0,
      limit: PAGE_SIZE,
      page,
      overrideAccess: false,
      req,
    })
    const observations = observationsResult.docs as MarketObservation[]

    const cardIds = Array.from(
      new Set(
        observations
          .map((observation) => toId(observation.card))
          .filter((id): id is number => id !== null),
      ),
    )
    const cardById = new Map<number, LinkedCardSummary>()
    if (cardIds.length > 0) {
      const cardsResult = await req.payload.find({
        collection: 'cards',
        where: { id: { in: cardIds } },
        depth: 0,
        limit: cardIds.length,
        pagination: false,
        overrideAccess: true,
      })
      for (const card of cardsResult.docs) {
        cardById.set(card.id, {
          id: card.id,
          name: card.name,
          code: card.code ?? null,
          price: typeof card.price === 'number' ? card.price : null,
        })
      }
    }

    rows = observations.map((observation) => {
      const sourceId = toId(observation.source)
      const source = sourceId !== null ? sourceById.get(sourceId) : undefined
      const cardId = toId(observation.card)
      const card = cardId !== null ? cardById.get(cardId) ?? null : null
      return {
        id: observation.id,
        sourceName: source?.name ?? (sourceId !== null ? `来源 #${sourceId}` : '—'),
        sourceType: observation.sourceType,
        sourceUrl: observation.sourceUrl,
        publishedAt: observation.publishedAt ?? null,
        syncedAt: observation.syncedAt ?? null,
        cardName: observation.cardName ?? null,
        collectorNo: observation.collectorNo ?? null,
        setCode: observation.setCode ?? null,
        series: observation.series ?? null,
        rarity: observation.rarity ?? null,
        language: observation.language ?? null,
        condition: observation.condition ?? null,
        price: typeof observation.price === 'number' ? observation.price : null,
        priceType: observation.priceType,
        currency: observation.currency ?? 'JPY',
        matchDecision: observation.matchDecision,
        matchScore: typeof observation.matchScore === 'number' ? observation.matchScore : null,
        matchMargin: typeof observation.matchMargin === 'number' ? observation.matchMargin : null,
        cardLinkSource: observation.cardLinkSource ?? 'none',
        card,
        candidates: parseCandidates(observation.matchCandidates),
      }
    })
    totalDocs = observationsResult.totalDocs
    totalPages = Math.max(1, observationsResult.totalPages ?? 1)
    currentPage = observationsResult.page ?? page
  }

  const queryParams: Record<string, string | undefined> = {
    tab,
    q: q || undefined,
    date: date || undefined,
    sourceType: sourceType || undefined,
    priceType: priceType || undefined,
    matchDecision: matchDecision || undefined,
    source: sourceFilter || undefined,
    status: statusFilter || undefined,
  }
  const pageHref = (target: number) =>
    `${adminRoute}/market?${buildQuery(queryParams, { page: target > 1 ? String(target) : undefined })}`
  const tabHref = (target: TabKey) =>
    `${adminRoute}/market?${buildQuery(queryParams, { tab: target, page: undefined })}`
  const resetHref = `${adminRoute}/market?${buildQuery({ tab })}`

  return (
    <DefaultTemplate
      i18n={initPageResult.req.i18n}
      locale={initPageResult.locale}
      params={params}
      payload={initPageResult.req.payload}
      permissions={initPageResult.permissions}
      req={initPageResult.req}
      searchParams={searchParams}
      user={user}
      viewActions={viewActions}
      visibleEntities={initPageResult.visibleEntities}
    >
      <Gutter className="admin-market">
        <header className="admin-market__header">
          <div>
            <h1 className="admin-market__title">每日行情管理</h1>
            <p className="admin-market__lead">
              已入库按「卡牌 + 日期 + 价格类型」展示参考价、趋势与审核；系统只给建议，审核确认前不会改写卡牌价格。未入库观测可人工挂接到卡牌，后续重同步不会覆盖。
            </p>
          </div>
          <div className="admin-market__count">
            {tab === 'matched' ? `${effectiveDate ?? ''} · ` : ''}共 {totalDocs} 条
          </div>
        </header>

        <nav className="admin-market__tabs" aria-label="每日行情分类">
          <a
            className={`admin-market__tab${tab === 'matched' ? ' is-active' : ''}`}
            href={tabHref('matched')}
            aria-current={tab === 'matched' ? 'page' : undefined}
          >
            已入库
          </a>
          <a
            className={`admin-market__tab${tab === 'unmatched' ? ' is-active' : ''}`}
            href={tabHref('unmatched')}
            aria-current={tab === 'unmatched' ? 'page' : undefined}
          >
            未入库
          </a>
        </nav>

        <form className="admin-market__filters" method="get" action={`${adminRoute}/market`}>
          <input type="hidden" name="tab" value={tab} />
          <label className="admin-market__filter">
            <span>日期</span>
            <input
              type="date"
              name="date"
              defaultValue={tab === 'matched' ? effectiveDate ?? '' : date}
            />
          </label>
          <label className="admin-market__filter admin-market__filter--grow">
            <span>关键词</span>
            <input
              type="search"
              name="q"
              defaultValue={q}
              placeholder={tab === 'matched' ? '卡名 / 编号 / 系列 / 稀有度' : '卡名 / 编号 / 卡包 / 原帖链接'}
            />
          </label>
          {tab === 'matched' ? (
            <label className="admin-market__filter">
              <span>审核状态</span>
              <select name="status" defaultValue={statusFilter}>
                <option value="">全部</option>
                <option value="pending">待审核</option>
                <option value="approved">已通过</option>
                <option value="ignored">已忽略</option>
              </select>
            </label>
          ) : (
            <>
              <label className="admin-market__filter">
                <span>来源</span>
                <select name="source" defaultValue={sourceFilter}>
                  <option value="">全部来源</option>
                  {sources.map((source) => (
                    <option key={source.id} value={source.id}>
                      {source.name}
                    </option>
                  ))}
                </select>
              </label>
              <label className="admin-market__filter">
                <span>来源类型</span>
                <select name="sourceType" defaultValue={sourceType}>
                  <option value="">全部</option>
                  <option value="market">市场（大店）</option>
                  <option value="local">当地（名古屋）</option>
                </select>
              </label>
              <label className="admin-market__filter">
                <span>匹配结论</span>
                <select name="matchDecision" defaultValue={matchDecision}>
                  <option value="">全部</option>
                  <option value="auto_match">自动匹配</option>
                  <option value="needs_review">待复核</option>
                  <option value="no_match">无匹配</option>
                  <option value="error">匹配失败</option>
                </select>
              </label>
            </>
          )}
          <label className="admin-market__filter">
            <span>价格类型</span>
            <select name="priceType" defaultValue={priceType}>
              <option value="">全部</option>
              <option value="buyback">买取</option>
              <option value="sale">卖价</option>
              <option value="unknown">未标明</option>
            </select>
          </label>
          <div className="admin-market__filter-actions">
            <button type="submit" className="admin-market__btn admin-market__btn--primary">
              筛选
            </button>
            <a className="admin-market__btn" href={resetHref}>
              重置
            </a>
          </div>
        </form>

        {tab === 'matched' ? (
          matchedRows.length === 0 ? (
            <div className="admin-market__empty">
              <p>
                {canReadReferences
                  ? `${effectiveDate ?? ''} 暂无参考价记录。同步带卡牌归属的行情观测后会自动计算。`
                  : '当前角色没有查看参考价的权限。'}
              </p>
            </div>
          ) : (
            <div className="admin-market__table-wrap">
              <table className="admin-market__table admin-market__table--matched">
                <thead>
                  <tr>
                    <th>卡牌（当前价格）</th>
                    <th>当日行情</th>
                    <th>参考价与规则</th>
                    <th>波动 / 趋势 / 明细</th>
                    <th>审核</th>
                  </tr>
                </thead>
                <tbody>
                  {matchedRows.map((row) => {
                    const key = `${row.card.id}|${row.date}|${row.priceType}`
                    const fluctuationPercent =
                      row.fluctuationRate !== null ? `${(row.fluctuationRate * 100).toFixed(1)}%` : '—'
                    return (
                      <tr key={row.id}>
                        <td>
                          <a
                            className="admin-market__card-link"
                            href={`/admin/collections/cards/${row.card.id}`}
                          >
                            {row.card.name}
                          </a>
                          <div className="admin-market__meta">
                            <span>#{row.card.id}</span>
                            {row.card.code ? <span>编号 {row.card.code}</span> : null}
                            {row.card.seriesName ? <span>{row.card.seriesName}</span> : null}
                            {row.card.rarityName ? <span>{row.card.rarityName}</span> : null}
                          </div>
                          <div className="admin-market__current">
                            <span className="admin-market__current-price">
                              {formatPrice(row.card.price)}
                            </span>
                            {buyMarkBadges(
                              row.card.isHighValue,
                              row.card.isNoDeduction,
                              row.card.stopBuyback,
                            )}
                          </div>
                        </td>
                        <td>
                          <div className="admin-market__quote">
                            <span>市场价</span>
                            <strong>{formatPrice(row.marketPrice)}</strong>
                            <em>{row.marketCount} 条</em>
                          </div>
                          <div className="admin-market__quote">
                            <span>当地价</span>
                            <strong>{formatPrice(row.localPrice)}</strong>
                            <em>{row.localCount} 条</em>
                          </div>
                          <div className="admin-market__meta">
                            <span>{PRICE_TYPE_LABELS[row.priceType] ?? row.priceType}</span>
                          </div>
                        </td>
                        <td>
                          <div className="admin-market__price">{formatPrice(row.referencePrice)}</div>
                          <div className="admin-market__meta">
                            {row.suggestedBuyMark ? (
                              <span className={`admin-market__badge admin-market__badge--${row.suggestedBuyMark}`}>
                                {BUY_MARK_LABELS[row.suggestedBuyMark] ?? row.suggestedBuyMark}
                              </span>
                            ) : null}
                          </div>
                          <div className="admin-market__meta">
                            <span>{row.ruleHit ? RULE_LABELS[row.ruleHit] ?? row.ruleHit : '—'}</span>
                          </div>
                          {row.requiresConfirmation ? (
                            <div className="admin-market__meta">
                              <span className="admin-market__badge admin-market__badge--needs_review">兜底需确认</span>
                            </div>
                          ) : null}
                          {row.previousReferencePrice !== null ? (
                            <div className="admin-market__meta">
                              <span>上一参考价 {formatPrice(row.previousReferencePrice)}</span>
                            </div>
                          ) : null}
                        </td>
                        <td>
                          <div className="admin-market__fluctuation">
                            <span
                              className={`admin-market__badge ${
                                row.fluctuationLevel === 'large'
                                  ? 'admin-market__badge--large'
                                  : 'admin-market__badge--normal'
                              }`}
                            >
                              {row.fluctuationLevel === 'large' ? '大幅波动' : '正常波动'}
                            </span>
                            <span className="admin-market__meta">波动 {fluctuationPercent}</span>
                          </div>
                          <details className="admin-market__details">
                            <summary>价格趋势</summary>
                            <TrendChart points={row.trend} />
                          </details>
                          <details className="admin-market__details">
                            <summary>当日观测明细（{row.observations.length} 条）</summary>
                            {row.observations.length === 0 ? (
                              <p className="admin-market__muted">暂无观测</p>
                            ) : (
                              <ul className="admin-market__obs-list">
                                {row.observations.map((observation) => (
                                  <li key={`${key}-${observation.id}`}>
                                    <div className="admin-market__obs-line">
                                      <span className={`admin-market__badge admin-market__badge--${observation.sourceType}`}>
                                        {SOURCE_TYPE_LABELS[observation.sourceType] ?? observation.sourceType}
                                      </span>
                                      <strong>{formatPrice(observation.price)}</strong>
                                      <span className="admin-market__muted">{observation.sourceName}</span>
                                    </div>
                                    <div className="admin-market__meta">
                                      <span>{formatDateTime(observation.publishedAt)}</span>
                                      <span>{LINK_SOURCE_LABELS[observation.cardLinkSource] ?? observation.cardLinkSource}</span>
                                      {observation.sourceUrl ? (
                                        <a href={observation.sourceUrl} target="_blank" rel="noreferrer noopener">
                                          原帖 ↗
                                        </a>
                                      ) : null}
                                    </div>
                                  </li>
                                ))}
                              </ul>
                            )}
                          </details>
                        </td>
                        <td>
                          <div className="admin-market__meta">
                            <span
                              className={`admin-market__badge admin-market__badge--status-${row.status}`}
                            >
                              {STATUS_LABELS[row.status] ?? row.status}
                            </span>
                          </div>
                          {row.status === 'pending' ? (
                            <PriceReferenceActions
                              referenceId={row.id}
                              referencePrice={row.referencePrice}
                              suggestedBuyMark={
                                row.suggestedBuyMark === 'high_value' || row.suggestedBuyMark === 'no_deduction'
                                  ? row.suggestedBuyMark
                                  : null
                              }
                              fluctuationLevel={row.fluctuationLevel}
                              requiresConfirmation={row.requiresConfirmation}
                              canApprove={canUpdateReferences && canUpdateCards}
                              canIgnore={canUpdateReferences}
                            />
                          ) : (
                            <div className="admin-market__audit">
                              <div className="admin-market__meta">
                                <span>审核人 {row.reviewedByName ?? '—'}</span>
                                <span>{formatDateTime(row.reviewedAt)}</span>
                              </div>
                              {row.status === 'approved' ? (
                                <>
                                  <div className="admin-market__meta">
                                    <span>写入价格 {formatPrice(row.appliedPrice)}</span>
                                    {row.appliedIsHighValue ? (
                                      <span className="admin-market__badge admin-market__badge--high">高价买取</span>
                                    ) : null}
                                    {row.appliedIsNoDeduction ? (
                                      <span className="admin-market__badge admin-market__badge--no-deduction">
                                        不减额买取
                                      </span>
                                    ) : null}
                                  </div>
                                  <div className="admin-market__meta">
                                    <span>写入前 {formatPrice(row.previousPrice)}</span>
                                    {row.previousIsHighValue ? <span>高价买取</span> : null}
                                    {row.previousIsNoDeduction ? <span>不减额买取</span> : null}
                                  </div>
                                </>
                              ) : null}
                            </div>
                          )}
                        </td>
                      </tr>
                    )
                  })}
                </tbody>
              </table>
            </div>
          )
        ) : rows.length === 0 ? (
          <div className="admin-market__empty">
            <p>暂无未入库的行情观测。</p>
          </div>
        ) : (
          <div className="admin-market__table-wrap">
            <table className="admin-market__table">
              <thead>
                <tr>
                  <th>观测卡牌</th>
                  <th>价格</th>
                  <th>来源</th>
                  <th>匹配</th>
                  <th>归属卡牌</th>
                </tr>
              </thead>
              <tbody>
                {rows.map((row) => (
                  <tr key={row.id}>
                    <td>
                      <div className="admin-market__primary">{row.cardName || '（未识别卡名）'}</div>
                      <div className="admin-market__meta">
                        {row.collectorNo ? <span>编号 {row.collectorNo}</span> : null}
                        {row.setCode ? <span>卡包 {row.setCode}</span> : null}
                        {row.series ? <span>{row.series}</span> : null}
                        {row.rarity ? <span>{row.rarity}</span> : null}
                        {row.language ? <span>{row.language}</span> : null}
                        {row.condition ? <span>{row.condition}</span> : null}
                      </div>
                    </td>
                    <td>
                      <div className="admin-market__price">{formatPrice(row.price)}</div>
                      <div className="admin-market__meta">
                        <span>{PRICE_TYPE_LABELS[row.priceType] ?? row.priceType}</span>
                        <span>{row.currency}</span>
                      </div>
                    </td>
                    <td>
                      <div className="admin-market__source">
                        <span className={`admin-market__badge admin-market__badge--${row.sourceType}`}>
                          {SOURCE_TYPE_LABELS[row.sourceType] ?? row.sourceType}
                        </span>
                        <span>{row.sourceName}</span>
                      </div>
                      <div className="admin-market__meta">
                        <span>{formatDateTime(row.publishedAt)}</span>
                        <a href={row.sourceUrl} target="_blank" rel="noreferrer noopener">
                          原帖 ↗
                        </a>
                      </div>
                    </td>
                    <td>
                      <div className="admin-market__decision">
                        <span className={`admin-market__badge admin-market__badge--${row.matchDecision}`}>
                          {DECISION_LABELS[row.matchDecision] ?? row.matchDecision}
                        </span>
                        {row.matchScore !== null ? (
                          <span className="admin-market__meta">分 {(row.matchScore * 100).toFixed(1)}%</span>
                        ) : null}
                      </div>
                      <div className="admin-market__meta">
                        <span>归属：{LINK_SOURCE_LABELS[row.cardLinkSource] ?? row.cardLinkSource}</span>
                        {row.syncedAt ? <span>同步 {formatDateTime(row.syncedAt)}</span> : null}
                      </div>
                    </td>
                    <td>
                      <MarketObservationActions
                        observationId={row.id}
                        linkedCard={row.card}
                        candidates={row.candidates}
                        canUpdate={canUpdateObservations}
                      />
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}

        {totalPages > 1 ? (
          <nav className="admin-market__pagination" aria-label="分页">
            {currentPage > 1 ? (
              <a className="admin-market__btn" href={pageHref(currentPage - 1)}>
                上一页
              </a>
            ) : (
              <span className="admin-market__btn is-disabled">上一页</span>
            )}
            <span className="admin-market__page-info">
              第 {currentPage} / {totalPages} 页
            </span>
            {currentPage < totalPages ? (
              <a className="admin-market__btn" href={pageHref(currentPage + 1)}>
                下一页
              </a>
            ) : (
              <span className="admin-market__btn is-disabled">下一页</span>
            )}
          </nav>
        ) : null}
      </Gutter>
    </DefaultTemplate>
  )
}

export default MarketView
