'use client'

/**
 * 列表里的「卖价」单元格：千分位显示 + 就地编辑。
 *
 * 改价是这个后台最频繁的运营动作之一。原来改一次要进详情页、找到价格字段、
 * 改数字、保存，四步；现在在列表里点铅笔、输入、回车即可。
 *
 * 写入走 Payload 自己的 REST（同域 cookie）。成功后只更新本单元格，不刷新
 * 列表：列表常按价格排序，重取会把这一行挪到别处，运营就找不到刚改的卡了。
 * 服务端 `beforeValidate` 仍会拦住「未停止买取却没填价格」的情况，失败时把
 * 服务端的提示原样弹出来，不做静默失败。
 */

import { toast } from '@payloadcms/ui'
import { Pencil } from 'lucide-react'
import type { DefaultCellComponentProps } from 'payload'
import React, { useEffect, useRef, useState } from 'react'

import { useAdminT } from '@/lib/admin/i18n/use-admin-t'
import { formatYen } from '@/lib/format'

export function PriceCell({ cellData, collectionSlug, rowData }: DefaultCellComponentProps) {
  const t = useAdminT()

  const docId = (rowData as { id?: number | string } | undefined)?.id
  const savedValue =
    typeof cellData === 'number' && Number.isFinite(cellData) ? Math.trunc(cellData) : null

  const [value, setValue] = useState<number | null>(savedValue)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [pending, setPending] = useState(false)
  const inputRef = useRef<HTMLInputElement>(null)
  const skipBlur = useRef(false)

  // 列表数据被重新取回时（排序、翻页、筛选）跟随服务端的值，本地保存的值以它为准。
  useEffect(() => {
    setValue(savedValue)
  }, [savedValue])

  useEffect(() => {
    if (!editing) return
    inputRef.current?.focus()
    inputRef.current?.select()
  }, [editing])

  const begin = () => {
    if (docId == null || pending) return
    skipBlur.current = false
    setDraft(value == null ? '' : formatYen(value))
    setEditing(true)
  }

  const cancel = () => {
    skipBlur.current = true
    setEditing(false)
  }

  const commit = async () => {
    if (pending || !editing) return
    const digits = draft.replace(/[^0-9０-９]/g, '').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
    const next = digits === '' ? null : Number(digits)
    const current = value ?? null

    if (next === current) {
      setEditing(false)
      return
    }

    setPending(true)
    try {
      const res = await fetch(`/api/${collectionSlug}/${docId}`, {
        body: JSON.stringify({ price: next }),
        credentials: 'include',
        headers: { 'Content-Type': 'application/json' },
        method: 'PATCH',
      })
      if (!res.ok) {
        const body = (await res.json().catch(() => null)) as
          | { errors?: { message?: string }[]; message?: string }
          | null
        throw new Error(body?.errors?.[0]?.message ?? body?.message ?? `HTTP ${res.status}`)
      }
      toast.success(t('price.updated', { price: next == null ? '—' : formatYen(next) }))
      // 只更新本单元格，保持当前列表顺序与滚动位置不变。
      setValue(next)
      setEditing(false)
    } catch (error) {
      toast.error(error instanceof Error ? error.message : t('price.updateFailed'))
      // 留在编辑态，方便直接修正后重试。
      inputRef.current?.focus()
    } finally {
      setPending(false)
    }
  }

  if (editing) {
    return (
      <span className="admin-pricecell admin-pricecell--editing">
        <input
          aria-label={t('price.input')}
          className="admin-pricecell__input"
          disabled={pending}
          inputMode="numeric"
          onBlur={() => {
            if (skipBlur.current) {
              skipBlur.current = false
              return
            }
            void commit()
          }}
          onChange={(event) => setDraft(event.target.value)}
          onKeyDown={(event) => {
            if (event.key === 'Enter') {
              event.preventDefault()
              skipBlur.current = true
              void commit()
            } else if (event.key === 'Escape') {
              event.preventDefault()
              cancel()
            }
          }}
          ref={inputRef}
          type="text"
          value={draft}
        />
      </span>
    )
  }

  return (
    <span className="admin-pricecell">
      <span className={`admin-pricecell__value${value == null ? ' admin-pricecell__value--empty' : ''}`}>
        {value == null ? t('price.notSet') : `¥${formatYen(value)}`}
      </span>
      {docId == null ? null : (
        <button
          aria-label={t('price.edit')}
          className="admin-pricecell__edit"
          disabled={pending}
          onClick={begin}
          title={t('price.edit')}
          type="button"
        >
          <Pencil className="admin-pricecell__icon" />
        </button>
      )}
    </span>
  )
}
