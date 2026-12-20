import { Gutter } from '@payloadcms/ui'
import { DefaultTemplate } from '@payloadcms/next/templates'
import { redirect } from 'next/navigation'
import React from 'react'
import type { AdminViewServerProps, Where } from 'payload'

import type { MarketObservation, MarketSource } from '@/payload-types'

import { MarketObservationActions } from './MarketObservationActions'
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

type TabKey = 'matched' | 'unmatched'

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

export async function MarketView({ initPageResult, params, searchParams, user, viewActions }: AdminViewServerProps) {
  const { permissions, req } = initPageResult
  const canRead = permissions.collections?.['market-observations']?.read === true
  const canUpdate = permissions.collections?.['market-observations']?.update === true
  if (!canRead) redirect(`${req.payload.config.routes.admin}/unauthorized`)

  const { admin: adminRoute } = req.payload.config.routes
  const rawTab = param(searchParams?.tab)
  const tab: TabKey = rawTab === 'unmatched' ? 'unmatched' : 'matched'
  const q = param(searchParams?.q)
  const date = param(searchParams?.date)
  const sourceType = param(searchParams?.sourceType)
  const priceType = param(searchParams?.priceType)
  const matchDecision = param(searchParams?.matchDecision)
  const sourceFilter = param(searchParams?.source)
  const rawPage = Number(param(searchParams?.page) || 1)
  const page = Number.isInteger(rawPage) && rawPage > 0 ? rawPage : 1

  const conditions: Where[] = [
    tab === 'matched' ? { card: { exists: true } } : { card: { exists: false } },
  ]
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

  const [sourcesResult, observationsResult] = await Promise.all([
    req.payload.find({
      collection: 'market-sources',
      sort: 'name',
      depth: 0,
      limit: 500,
      pagination: false,
      overrideAccess: true,
    }),
    req.payload.find({
      collection: 'market-observations',
      where: { and: conditions },
      sort: tab === 'unmatched' ? ['-publishedAt', '-syncedAt'] : ['-publishedAt', '-syncedAt'],
      depth: 0,
      limit: PAGE_SIZE,
      page,
      overrideAccess: false,
      req,
    }),
  ])

  const sources = sourcesResult.docs as MarketSource[]
  const sourceById = new Map<number, MarketSource>(sources.map((source) => [source.id, source]))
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

  const rows: MarketObservationRow[] = observations.map((observation) => {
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

  const queryParams: Record<string, string | undefined> = {
    tab,
    q: q || undefined,
    date: date || undefined,
    sourceType: sourceType || undefined,
    priceType: priceType || undefined,
    matchDecision: matchDecision || undefined,
    source: sourceFilter || undefined,
  }
  const pageHref = (target: number) =>
    `${adminRoute}/market?${buildQuery(queryParams, { page: target > 1 ? String(target) : undefined })}`
  const tabHref = (target: TabKey) =>
    `${adminRoute}/market?${buildQuery(queryParams, { tab: target, page: undefined })}`
  const resetHref = `${adminRoute}/market?${buildQuery({ tab })}`

  const totalPages = Math.max(1, observationsResult.totalPages ?? 1)
  const currentPage = observationsResult.page ?? page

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
              采集项目同步的行情观测。未入库观测可人工挂接到卡牌，归属方式会记为「人工指定」，后续重同步不会覆盖。
            </p>
          </div>
          <div className="admin-market__count">共 {observationsResult.totalDocs} 条</div>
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
            <span>发布日期</span>
            <input type="date" name="date" defaultValue={date} />
          </label>
          <label className="admin-market__filter admin-market__filter--grow">
            <span>关键词</span>
            <input type="search" name="q" defaultValue={q} placeholder="卡名 / 编号 / 卡包 / 原帖链接" />
          </label>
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
            <span>价格类型</span>
            <select name="priceType" defaultValue={priceType}>
              <option value="">全部</option>
              <option value="buyback">买取</option>
              <option value="sale">卖价</option>
              <option value="unknown">未标明</option>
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
          <div className="admin-market__filter-actions">
            <button type="submit" className="admin-market__btn admin-market__btn--primary">
              筛选
            </button>
            <a className="admin-market__btn" href={resetHref}>
              重置
            </a>
          </div>
        </form>

        {rows.length === 0 ? (
          <div className="admin-market__empty">
            <p>{tab === 'matched' ? '暂无已入库的行情观测。' : '暂无未入库的行情观测。'}</p>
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
                        canUpdate={canUpdate}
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
