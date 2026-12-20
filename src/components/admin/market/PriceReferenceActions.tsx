'use client'

import { useRouter } from 'next/navigation'
import React, { useState } from 'react'

interface PriceReferenceActionsProps {
  referenceId: number
  referencePrice: number | null
  suggestedBuyMark: 'high_value' | 'no_deduction' | null
  fluctuationLevel: string
  requiresConfirmation: boolean
  canApprove: boolean
  canIgnore: boolean
}

export function PriceReferenceActions({
  referenceId,
  referencePrice,
  suggestedBuyMark,
  fluctuationLevel,
  requiresConfirmation,
  canApprove,
  canIgnore,
}: PriceReferenceActionsProps) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [price, setPrice] = useState(referencePrice !== null ? String(referencePrice) : '')
  const [buyMark, setBuyMark] = useState<'high_value' | 'no_deduction'>(
    suggestedBuyMark ?? 'high_value',
  )
  const [confirmed, setConfirmed] = useState(false)

  const needsConfirm = fluctuationLevel === 'large' || requiresConfirmation
  const canQuickPass = !needsConfirm && referencePrice !== null && suggestedBuyMark !== null

  async function submit(body: Record<string, unknown>) {
    if (busy) return
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/market-admin/price-references/${referenceId}/apply`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(body),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) throw new Error(data.error || '操作失败')
      setOpen(false)
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  if (!canApprove && !canIgnore) {
    return <span className="admin-market__muted">只读</span>
  }

  return (
    <div className="admin-market__actions">
      <div className="admin-market__action-row">
        {canApprove && canQuickPass ? (
          <button
            type="button"
            className="admin-market__btn admin-market__btn--primary"
            disabled={busy}
            onClick={() => void submit({ action: 'approve', confirmLarge: false })}
          >
            {busy ? '处理中…' : '快速通过'}
          </button>
        ) : null}
        {canApprove ? (
          <button
            type="button"
            className={`admin-market__btn${needsConfirm ? ' admin-market__btn--primary' : ''}`}
            aria-expanded={open}
            disabled={busy}
            onClick={() => {
              setOpen((value) => !value)
              setError(null)
            }}
          >
            {open ? '收起' : needsConfirm ? '确认设价' : '修改后设价'}
          </button>
        ) : null}
        {canIgnore ? (
          <button
            type="button"
            className="admin-market__btn admin-market__btn--ghost"
            disabled={busy}
            onClick={() => void submit({ action: 'ignore' })}
          >
            忽略
          </button>
        ) : null}
      </div>

      {open && canApprove ? (
        <div className="admin-market__apply-panel">
          {needsConfirm ? (
            <p className="admin-market__warning">
              {fluctuationLevel === 'large'
                ? '价格波动超过阈值，可能是抓取错误或异常，请核对观测明细与趋势后确认。'
                : '命中兜底规则（当地价低于市场价超过 5%），请核对后再确认。'}
            </p>
          ) : null}
          <label className="admin-market__field">
            <span>写入价格</span>
            <input
              type="number"
              min={1}
              step={1}
              value={price}
              onChange={(event) => setPrice(event.target.value)}
              disabled={busy}
            />
          </label>
          <label className="admin-market__field">
            <span>买取标记</span>
            <select
              value={buyMark}
              onChange={(event) => setBuyMark(event.target.value as 'high_value' | 'no_deduction')}
              disabled={busy}
            >
              <option value="high_value">高价买取</option>
              <option value="no_deduction">不减额买取</option>
            </select>
          </label>
          {needsConfirm ? (
            <label className="admin-market__check">
              <input
                type="checkbox"
                checked={confirmed}
                onChange={(event) => setConfirmed(event.target.checked)}
                disabled={busy}
              />
              <span>我已确认波动与来源明细，仍按此价格写入卡牌</span>
            </label>
          ) : null}
          <button
            type="button"
            className="admin-market__btn admin-market__btn--primary"
            disabled={busy || price.trim() === '' || (needsConfirm && !confirmed)}
            onClick={() =>
              void submit({
                action: 'approve',
                price: Number(price),
                buyMark,
                confirmLarge: needsConfirm ? confirmed : true,
              })
            }
          >
            {busy ? '写入中…' : '确认写入卡牌价格'}
          </button>
        </div>
      ) : null}

      {error ? <p className="admin-market__error">{error}</p> : null}
    </div>
  )
}
