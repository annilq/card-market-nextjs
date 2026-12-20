'use client'

import { useRouter } from 'next/navigation'
import React, { useState } from 'react'

import type { LinkCandidate, LinkedCardSummary } from './types'

interface MarketObservationActionsProps {
  observationId: number
  linkedCard: LinkedCardSummary | null
  candidates: LinkCandidate[]
  canUpdate: boolean
}

interface CardSearchResult {
  id: number
  name: string
  code: string | null
  price: number | null
}

function toSearchResult(raw: unknown): CardSearchResult | null {
  if (!raw || typeof raw !== 'object') return null
  const record = raw as Record<string, unknown>
  if (typeof record.id !== 'number' || typeof record.name !== 'string') return null
  return {
    id: record.id,
    name: record.name,
    code: typeof record.code === 'string' ? record.code : null,
    price: typeof record.price === 'number' ? record.price : null,
  }
}

export function MarketObservationActions({
  observationId,
  linkedCard,
  candidates,
  canUpdate,
}: MarketObservationActionsProps) {
  const router = useRouter()
  const [open, setOpen] = useState(false)
  const [busy, setBusy] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [query, setQuery] = useState('')
  const [searching, setSearching] = useState(false)
  const [results, setResults] = useState<CardSearchResult[]>([])

  async function linkTo(cardId: number | null) {
    if (!canUpdate || busy) return
    setBusy(true)
    setError(null)
    try {
      const response = await fetch(`/api/market-admin/observations/${observationId}/link`, {
        method: 'POST',
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ cardId }),
      })
      const data = (await response.json().catch(() => ({}))) as { error?: string }
      if (!response.ok) throw new Error(data.error || '操作失败')
      setOpen(false)
      setQuery('')
      setResults([])
      router.refresh()
    } catch (err) {
      setError(err instanceof Error ? err.message : '操作失败')
    } finally {
      setBusy(false)
    }
  }

  async function searchCards(event: React.FormEvent) {
    event.preventDefault()
    const keyword = query.trim()
    if (!keyword || searching) return
    setSearching(true)
    setError(null)
    try {
      const params = new URLSearchParams({ depth: '0', limit: '8' })
      params.set('where[or][0][name][like]', keyword)
      params.set('where[or][1][code][like]', keyword)
      if (/^\d+$/.test(keyword)) params.set('where[or][2][id][equals]', keyword)
      const response = await fetch(`/api/cards?${params.toString()}`, { credentials: 'include' })
      const data = (await response.json().catch(() => ({}))) as { docs?: unknown[]; error?: string }
      if (!response.ok) throw new Error(data.error || '检索卡牌失败')
      setResults((data.docs ?? []).map(toSearchResult).filter((item): item is CardSearchResult => item !== null))
    } catch (err) {
      setError(err instanceof Error ? err.message : '检索卡牌失败')
    } finally {
      setSearching(false)
    }
  }

  if (!canUpdate) {
    return linkedCard ? (
      <a className="admin-market__card-link" href={`/admin/collections/cards/${linkedCard.id}`}>
        {linkedCard.name}
      </a>
    ) : (
      <span className="admin-market__muted">只读</span>
    )
  }

  return (
    <div className="admin-market__actions">
      {linkedCard ? (
        <>
          <a className="admin-market__card-link" href={`/admin/collections/cards/${linkedCard.id}`}>
            {linkedCard.name}
          </a>
          <button
            type="button"
            className="admin-market__btn admin-market__btn--ghost"
            disabled={busy}
            onClick={() => void linkTo(null)}
          >
            {busy ? '处理中…' : '解绑'}
          </button>
        </>
      ) : (
        <button
          type="button"
          className="admin-market__btn admin-market__btn--primary"
          aria-expanded={open}
          onClick={() => {
            setOpen((value) => !value)
            setError(null)
          }}
        >
          {open ? '收起挂接' : '人工挂接'}
        </button>
      )}

      {open && !linkedCard ? (
        <div className="admin-market__link-panel">
          {candidates.length > 0 ? (
            <div className="admin-market__candidate-block">
              <div className="admin-market__panel-title">匹配候选</div>
              <ul className="admin-market__candidates">
                {candidates.slice(0, 5).map((candidate) => (
                  <li key={candidate.cardId}>
                    <button
                      type="button"
                      className="admin-market__candidate"
                      disabled={busy}
                      onClick={() => void linkTo(candidate.cardId)}
                    >
                      <span className="admin-market__candidate-name">
                        {candidate.name}
                        {candidate.code ? <em> {candidate.code}</em> : null}
                      </span>
                      <span className="admin-market__candidate-score">
                        {candidate.price !== null ? `¥${candidate.price.toLocaleString('ja-JP')} · ` : ''}
                        {(candidate.score * 100).toFixed(1)}%
                      </span>
                    </button>
                  </li>
                ))}
              </ul>
            </div>
          ) : null}

          <form className="admin-market__search" onSubmit={searchCards}>
            <input
              type="search"
              value={query}
              onChange={(event) => setQuery(event.target.value)}
              placeholder="按卡名 / 编号 / ID 检索卡牌"
              aria-label="检索卡牌"
            />
            <button type="submit" className="admin-market__btn" disabled={searching || query.trim() === ''}>
              {searching ? '检索中…' : '检索'}
            </button>
          </form>

          {results.length > 0 ? (
            <ul className="admin-market__candidates">
              {results.map((result) => (
                <li key={result.id}>
                  <button
                    type="button"
                    className="admin-market__candidate"
                    disabled={busy}
                    onClick={() => void linkTo(result.id)}
                  >
                    <span className="admin-market__candidate-name">
                      {result.name}
                      {result.code ? <em> {result.code}</em> : null}
                    </span>
                    <span className="admin-market__candidate-score">
                      #{result.id}
                      {result.price !== null ? ` · ¥${result.price.toLocaleString('ja-JP')}` : ''}
                    </span>
                  </button>
                </li>
              ))}
            </ul>
          ) : null}

          {error ? <p className="admin-market__error">{error}</p> : null}
        </div>
      ) : null}

      {error && !open ? <p className="admin-market__error">{error}</p> : null}
    </div>
  )
}
