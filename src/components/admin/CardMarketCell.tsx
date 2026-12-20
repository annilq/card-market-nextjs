import type { DefaultServerCellComponentProps } from 'payload'
import React from 'react'

import { loadCardMarketSummary } from '@/lib/card-market-summary'

const PRICE_TYPE_LABELS: Record<string, string> = {
  buyback: '买取',
  sale: '卖价',
  unknown: '未标明',
}

function formatPrice(value: number): string {
  return `¥${value.toLocaleString('ja-JP')}`
}

function formatObservedAt(value: string | null): string {
  if (!value) return ''
  const date = new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Intl.DateTimeFormat('ja-JP', {
    timeZone: 'Asia/Tokyo',
    month: '2-digit',
    day: '2-digit',
    hour: '2-digit',
    minute: '2-digit',
    hour12: false,
  }).format(date)
}

/**
 * 卡牌列表「行情」列：常显其他来源的市场价 / 当地价摘要（按价格类型分组，
 * 不混排），点击进入该卡的全部行情、趋势与参考价详情。
 */
export async function CardMarketCell({ rowData, payload }: DefaultServerCellComponentProps) {
  const row = (rowData ?? {}) as Record<string, unknown>
  if (typeof row.id !== 'number') return null
  const summary = await loadCardMarketSummary(payload, row.id)
  if (!summary || summary.priceTypes.length === 0) return null

  const adminRoute = payload.config.routes.admin
  const observedLabel = formatObservedAt(summary.latestObservedAt)

  return (
    <a
      className="admin-cardmarketcell"
      href={`${adminRoute}/card-market?cardId=${row.id}`}
      title="查看全部行情、趋势与参考价"
    >
      {summary.priceTypes.map((group) => (
        <span className="admin-cardmarketcell__group" key={group.priceType}>
          <span className="admin-cardmarketcell__type">
            {PRICE_TYPE_LABELS[group.priceType] ?? group.priceType}
          </span>
          {group.marketPrice !== null ? (
            <span className="admin-cardmarketcell__price">
              市场 <strong>{formatPrice(group.marketPrice)}</strong>
              <em>({group.marketCount}条)</em>
            </span>
          ) : null}
          {group.localPrice !== null ? (
            <span className="admin-cardmarketcell__price">
              当地 <strong>{formatPrice(group.localPrice)}</strong>
              <em>({group.localCount}条)</em>
            </span>
          ) : null}
        </span>
      ))}
      {observedLabel ? <span className="admin-cardmarketcell__time">{observedLabel} 更新</span> : null}
    </a>
  )
}
