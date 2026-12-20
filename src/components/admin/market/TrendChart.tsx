import React from 'react'

export interface TrendPoint {
  date: string
  marketPrice: number | null
  localPrice: number | null
  referencePrice: number | null
}

const WIDTH = 260
const HEIGHT = 92
const LEFT = 30
const RIGHT = 8
const TOP = 8
const BOTTOM = 20

function formatShortPrice(value: number): string {
  if (value >= 10000) return `${Math.round(value / 1000) / 10}万`
  return value.toLocaleString('ja-JP')
}

export function TrendChart({ points }: { points: readonly TrendPoint[] }) {
  const sorted = [...points].sort((a, b) => a.date.localeCompare(b.date))
  if (sorted.length === 0) {
    return <p className="admin-market__muted">暂无历史参考价</p>
  }

  const values: number[] = []
  for (const point of sorted) {
    for (const value of [point.marketPrice, point.localPrice, point.referencePrice]) {
      if (typeof value === 'number' && Number.isFinite(value) && value > 0) values.push(value)
    }
  }
  if (values.length === 0) {
    return <p className="admin-market__muted">暂无历史价格曲线</p>
  }

  const rawMin = Math.min(...values)
  const rawMax = Math.max(...values)
  const padding = rawMax === rawMin ? Math.max(1, rawMax * 0.1) : (rawMax - rawMin) * 0.12
  const minValue = Math.max(0, rawMin - padding)
  const maxValue = rawMax + padding

  const xFor = (index: number): number => {
    if (sorted.length === 1) return LEFT + (WIDTH - LEFT - RIGHT) / 2
    return LEFT + ((WIDTH - LEFT - RIGHT) * index) / (sorted.length - 1)
  }
  const yFor = (value: number): number =>
    TOP + ((maxValue - value) / (maxValue - minValue)) * (HEIGHT - TOP - BOTTOM)

  const series = [
    { key: 'marketPrice' as const, label: '市场价', color: '#db261d' },
    { key: 'localPrice' as const, label: '当地价', color: '#16a34a' },
    { key: 'referencePrice' as const, label: '参考价', color: '#2563eb' },
  ]

  return (
    <div className="admin-market__trend">
      <svg
        viewBox={`0 0 ${WIDTH} ${HEIGHT}`}
        width={WIDTH}
        height={HEIGHT}
        role="img"
        aria-label="价格趋势图"
      >
        <line
          x1={LEFT}
          y1={HEIGHT - BOTTOM}
          x2={WIDTH - RIGHT}
          y2={HEIGHT - BOTTOM}
          stroke="currentColor"
          strokeOpacity={0.2}
          strokeWidth={1}
        />
        <text x={0} y={TOP + 4} fontSize={9} fill="currentColor" fillOpacity={0.65}>
          {formatShortPrice(maxValue)}
        </text>
        <text x={0} y={HEIGHT - BOTTOM} fontSize={9} fill="currentColor" fillOpacity={0.65}>
          {formatShortPrice(minValue)}
        </text>
        {series.map((item) => {
          const valid = sorted
            .map((point, index) => ({ point, index, value: point[item.key] }))
            .filter((entry): entry is { point: TrendPoint; index: number; value: number } =>
              typeof entry.value === 'number' && Number.isFinite(entry.value),
            )
          if (valid.length === 0) return null
          const polyline = valid.map((entry) => `${xFor(entry.index)},${yFor(entry.value)}`).join(' ')
          return (
            <g key={item.key}>
              {valid.length > 1 ? (
                <polyline
                  points={polyline}
                  fill="none"
                  stroke={item.color}
                  strokeWidth={1.6}
                  strokeLinejoin="round"
                  strokeLinecap="round"
                />
              ) : null}
              {valid.map((entry) => (
                <circle
                  key={`${item.key}-${entry.point.date}`}
                  cx={xFor(entry.index)}
                  cy={yFor(entry.value)}
                  r={2.4}
                  fill={item.color}
                >
                  <title>{`${entry.point.date} ${item.label} ¥${entry.value.toLocaleString('ja-JP')}`}</title>
                </circle>
              ))}
            </g>
          )
        })}
        <text x={LEFT} y={HEIGHT - 4} fontSize={9} fill="currentColor" fillOpacity={0.65}>
          {sorted[0]?.date.slice(5) ?? ''}
        </text>
        <text
          x={WIDTH - RIGHT}
          y={HEIGHT - 4}
          fontSize={9}
          fill="currentColor"
          fillOpacity={0.65}
          textAnchor="end"
        >
          {sorted[sorted.length - 1]?.date.slice(5) ?? ''}
        </text>
      </svg>
      <ul className="admin-market__trend-legend">
        {series.map((item) => (
          <li key={item.key}>
            <span className="admin-market__trend-dot" style={{ backgroundColor: item.color }} />
            {item.label}
          </li>
        ))}
      </ul>
    </div>
  )
}
