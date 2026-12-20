import { Gutter } from '@payloadcms/ui'
import { DefaultTemplate } from '@payloadcms/next/templates'
import { redirect } from 'next/navigation'
import React from 'react'
import type { AdminViewServerProps } from 'payload'

import {
  loadCardMarketDetail,
  type CardMarketObservationDetail,
  type CardMarketReferenceDetail,
} from '@/lib/card-market-summary'

import { TrendChart } from './TrendChart'

const PRICE_TYPE_ORDER = ['buyback', 'sale', 'unknown'] as const
const PRICE_TYPE_LABELS: Record<string, string> = {
  buyback: '买取',
  sale: '卖价',
  unknown: '未标明',
}
const SOURCE_TYPE_LABELS: Record<string, string> = {
  market: '市场（大店）',
  local: '当地（名古屋）',
}
const RULE_LABELS: Record<string, string> = {
  R1: 'R1 基准兜底',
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
const LINK_SOURCE_LABELS: Record<string, string> = {
  none: '未归属',
  auto: '自动匹配',
  manual: '人工指定',
}

function param(value: string | string[] | undefined): string {
  if (Array.isArray(value)) return value[0]?.trim() ?? ''
  return value?.trim() ?? ''
}

function relationName(value: unknown): string | null {
  if (value && typeof value === 'object' && typeof (value as { name?: unknown }).name === 'string') {
    return (value as { name: string }).name
  }
  return null
}

function formatPrice(value: number | null | undefined): string {
  if (typeof value !== 'number' || !Number.isFinite(value)) return '—'
  return `¥${value.toLocaleString('ja-JP')}`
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

function buyMarkBadges(isHighValue: boolean, isNoDeduction: boolean, stopBuyback: boolean) {
  if (isHighValue) return <span className="admin-market__badge admin-market__badge--high">高价买取</span>
  if (isNoDeduction) {
    return <span className="admin-market__badge admin-market__badge--no-deduction">不减额买取</span>
  }
  if (stopBuyback) return <span className="admin-market__badge">停止买取</span>
  return <span className="admin-market__muted">无标记</span>
}

function observationsBySourceType(observations: readonly CardMarketObservationDetail[], sourceType: string) {
  return observations.filter((observation) => observation.sourceType === sourceType)
}

function ObservationList({
  title,
  observations,
}: {
  title: string
  observations: readonly CardMarketObservationDetail[]
}) {
  return (
    <div className="admin-cardmarket__obs-group">
      <h4 className="admin-cardmarket__subheading">
        {title} <span className="admin-market__muted">{observations.length} 条</span>
      </h4>
      {observations.length === 0 ? (
        <p className="admin-market__muted">暂无观测</p>
      ) : (
        <ul className="admin-market__obs-list">
          {observations.map((observation) => (
            <li key={observation.id}>
              <div className="admin-market__obs-line">
                <strong>{formatPrice(observation.price)}</strong>
                <span>{observation.sourceName}</span>
                <span className={`admin-market__badge admin-market__badge--${observation.sourceType}`}>
                  {SOURCE_TYPE_LABELS[observation.sourceType] ?? observation.sourceType}
                </span>
              </div>
              <div className="admin-market__meta">
                <span>{formatDateTime(observation.publishedAt ?? observation.syncedAt)}</span>
                {observation.cardName ? <span>卡名 {observation.cardName}</span> : null}
                {observation.collectorNo ? <span>编号 {observation.collectorNo}</span> : null}
                {observation.setCode ? <span>卡包 {observation.setCode}</span> : null}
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
    </div>
  )
}

function ReferenceSection({
  priceType,
  references,
  observations,
}: {
  priceType: string
  references: readonly CardMarketReferenceDetail[]
  observations: readonly CardMarketObservationDetail[]
}) {
  const sortedRefs = [...references].sort((a, b) => a.date.localeCompare(b.date))
  const latest = sortedRefs[sortedRefs.length - 1]
  const trendPoints = sortedRefs.map((reference) => ({
    date: reference.date,
    marketPrice: reference.marketPrice,
    localPrice: reference.localPrice,
    referencePrice: reference.referencePrice,
  }))
  const marketObs = observationsBySourceType(observations, 'market')
  const localObs = observationsBySourceType(observations, 'local')

  return (
    <section className="admin-cardmarket__section">
      <h2 className="admin-cardmarket__section-title">{PRICE_TYPE_LABELS[priceType] ?? priceType}行情</h2>

      {latest ? (
        <>
          <div className="admin-cardmarket__summary">
            <div className="admin-cardmarket__stat">
              <span>最新快照日期</span>
              <strong>{latest.date}</strong>
            </div>
            <div className="admin-cardmarket__stat">
              <span>市场价（大店均价）</span>
              <strong>{formatPrice(latest.marketPrice)}</strong>
              <em>{latest.marketCount} 条</em>
            </div>
            <div className="admin-cardmarket__stat">
              <span>当地价（名古屋最高）</span>
              <strong>{formatPrice(latest.localPrice)}</strong>
              <em>{latest.localCount} 条</em>
            </div>
            <div className="admin-cardmarket__stat">
              <span>参考价</span>
              <strong>{formatPrice(latest.referencePrice)}</strong>
              <em>{latest.suggestedBuyMark ? BUY_MARK_LABELS[latest.suggestedBuyMark] : '—'}</em>
            </div>
            <div className="admin-cardmarket__stat">
              <span>规则 / 审核</span>
              <strong>{latest.ruleHit ? RULE_LABELS[latest.ruleHit] ?? latest.ruleHit : '—'}</strong>
              <em>{STATUS_LABELS[latest.status] ?? latest.status}</em>
            </div>
          </div>

          <div className="admin-cardmarket__trend-block">
            <TrendChart points={trendPoints} />
          </div>

          <h3 className="admin-cardmarket__subheading">参考价历史</h3>
          <div className="admin-cardmarket__table-wrap">
            <table className="admin-cardmarket__table">
              <thead>
                <tr>
                  <th>日期</th>
                  <th>市场价（条数）</th>
                  <th>当地价（条数）</th>
                  <th>参考价</th>
                  <th>规则 / 建议</th>
                  <th>波动</th>
                  <th>状态</th>
                  <th>审核 / 写入</th>
                </tr>
              </thead>
              <tbody>
                {[...sortedRefs].reverse().map((reference) => (
                  <tr key={`${priceType}-${reference.id}`}>
                    <td>{reference.date}</td>
                    <td>
                      {formatPrice(reference.marketPrice)} <em>({reference.marketCount})</em>
                    </td>
                    <td>
                      {formatPrice(reference.localPrice)} <em>({reference.localCount})</em>
                    </td>
                    <td>
                      <strong>{formatPrice(reference.referencePrice)}</strong>
                    </td>
                    <td>
                      {reference.ruleHit ? RULE_LABELS[reference.ruleHit] ?? reference.ruleHit : '—'}
                      {reference.suggestedBuyMark ? (
                        <div className="admin-market__meta">
                          <span
                            className={`admin-market__badge admin-market__badge--${reference.suggestedBuyMark}`}
                          >
                            {BUY_MARK_LABELS[reference.suggestedBuyMark] ?? reference.suggestedBuyMark}
                          </span>
                          {reference.requiresConfirmation ? (
                            <span className="admin-market__badge admin-market__badge--needs_review">需确认</span>
                          ) : null}
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <span
                        className={`admin-market__badge ${
                          reference.fluctuationLevel === 'large'
                            ? 'admin-market__badge--large'
                            : 'admin-market__badge--normal'
                        }`}
                      >
                        {reference.fluctuationLevel === 'large' ? '大幅' : '正常'}
                      </span>
                      {reference.fluctuationRate !== null ? (
                        <div className="admin-market__meta">
                          <span>{(reference.fluctuationRate * 100).toFixed(1)}%</span>
                        </div>
                      ) : null}
                    </td>
                    <td>
                      <span
                        className={`admin-market__badge admin-market__badge--status-${reference.status}`}
                      >
                        {STATUS_LABELS[reference.status] ?? reference.status}
                      </span>
                    </td>
                    <td>
                      {reference.status === 'approved' ? (
                        <>
                          <div>{formatPrice(reference.appliedPrice)}</div>
                          <div className="admin-market__meta">
                            {reference.appliedIsHighValue ? <span>高价买取</span> : null}
                            {reference.appliedIsNoDeduction ? <span>不减额买取</span> : null}
                          </div>
                        </>
                      ) : null}
                      {reference.reviewedAt ? (
                        <div className="admin-market__meta">
                          <span>{formatDateTime(reference.reviewedAt)}</span>
                        </div>
                      ) : null}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <p className="admin-market__muted">该价格类型暂无参考价快照。</p>
      )}

      <div className="admin-cardmarket__obs-grid">
        <ObservationList title="市场（大店）观测" observations={marketObs} />
        <ObservationList title="当地（名古屋）观测" observations={localObs} />
      </div>
    </section>
  )
}

export async function CardMarketView({ initPageResult, params, searchParams, user, viewActions }: AdminViewServerProps) {
  const { permissions, req } = initPageResult
  const canReadCards = permissions.collections?.cards?.read === true
  if (!canReadCards) redirect(`${req.payload.config.routes.admin}/unauthorized`)

  const { admin: adminRoute } = req.payload.config.routes
  const rawCardId = param(searchParams?.cardId)
  const cardId = /^\d+$/.test(rawCardId) ? Number(rawCardId) : null

  let card: Record<string, unknown> | null = null
  let loadError: string | null = null
  if (cardId === null) {
    loadError = '缺少有效的 cardId 参数。'
  } else {
    try {
      const cardDoc = await req.payload.findByID({
        collection: 'cards',
        id: cardId,
        depth: 1,
        overrideAccess: false,
        req,
      })
      card = cardDoc as unknown as Record<string, unknown>
    } catch {
      loadError = `卡牌 #${cardId} 不存在或无权查看。`
    }
  }

  const detail = cardId !== null && card !== null ? await loadCardMarketDetail(req.payload, cardId) : null
  const priceTypes: string[] = []
  for (const type of PRICE_TYPE_ORDER) {
    const hasRefs = detail?.references.some((reference) => reference.priceType === type) ?? false
    const hasObs = detail?.observations.some((observation) => observation.priceType === type) ?? false
    if (hasRefs || hasObs) priceTypes.push(type)
  }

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
      <Gutter className="admin-cardmarket">
        <div className="admin-cardmarket__topbar">
          <a className="admin-market__btn" href={`${adminRoute}/collections/cards`}>
            ← 返回卡牌列表
          </a>
          {cardId !== null ? (
            <a className="admin-market__btn" href={`${adminRoute}/collections/cards/${cardId}`}>
              编辑卡牌
            </a>
          ) : null}
        </div>

        {loadError || !card || !detail ? (
          <div className="admin-market__empty">
            <p>{loadError ?? '卡牌不存在。'}</p>
          </div>
        ) : (
          <>
            <header className="admin-cardmarket__header">
              <div>
                <h1 className="admin-market__title">
                  {typeof card.name === 'string' ? card.name : `卡牌 #${cardId}`}
                  <span className="admin-market__muted"> 行情详情</span>
                </h1>
                <div className="admin-market__meta">
                  <span>#{cardId}</span>
                  {typeof card.code === 'string' && card.code ? <span>编号 {card.code}</span> : null}
                  {relationName(card.series) ? <span>{relationName(card.series)}</span> : null}
                  {relationName(card.rarity) ? <span>{relationName(card.rarity)}</span> : null}
                </div>
              </div>
              <div className="admin-cardmarket__current">
                <span className="admin-market__muted">当前卡牌价格</span>
                <strong>{formatPrice(typeof card.price === 'number' ? card.price : null)}</strong>
                {buyMarkBadges(
                  card.isHighValue === true,
                  card.isNoDeduction === true,
                  card.stopBuyback === true,
                )}
              </div>
            </header>

            {priceTypes.length === 0 ? (
              <div className="admin-market__empty">
                <p>该卡暂无行情观测与参考价记录。</p>
              </div>
            ) : (
              priceTypes.map((priceType) => (
                <ReferenceSection
                  key={priceType}
                  priceType={priceType}
                  references={detail.references.filter((reference) => reference.priceType === priceType)}
                  observations={detail.observations.filter((observation) => observation.priceType === priceType)}
                />
              ))
            )}
          </>
        )}
      </Gutter>
    </DefaultTemplate>
  )
}

export default CardMarketView
