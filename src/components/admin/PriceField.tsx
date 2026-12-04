'use client'

/**
 * 卡牌价格输入框。
 *
 * 原生 number 字段的 `<input type="number">` 既不能显示千分位，也不接受带逗号的
 * 粘贴值（浏览器会直接丢成空串）。这里复用 Payload 的字段外壳（标签 / 错误 /
 * 说明 / 条件显示），只把输入控件换成文本：显示时按千分位分组，输入时允许
 * 逗号、空格、全角数字等噪音，写回表单的仍是纯数字。
 *
 * 光标在每次重新格式化后按「光标前有几个数字」还原，否则用户删中间一位时
 * 光标会跳到末尾。
 */

import { getTranslation } from '@payloadcms/translations'
import {
  FieldDescription,
  FieldError,
  FieldLabel,
  fieldBaseClass,
  useField,
  useTranslation,
  withCondition,
} from '@payloadcms/ui'
import type { NumberFieldClientProps, StaticLabel, Validate } from 'payload'
import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react'

import { formatYen } from '@/lib/format'

/** 半角 / 全角数字、逗号、空格、货币符号都先去噪，只留数字。 */
function toDigits(raw: string): string {
  return raw.replace(/[^0-9０-９]/g, '').replace(/[０-９]/g, (c) => String.fromCharCode(c.charCodeAt(0) - 0xfee0))
}

function formatDigits(digits: string): string {
  return digits ? formatYen(Number(digits)) : ''
}

/** 格式化文本里第 count 个数字之后的位置。 */
function caretForDigitCount(text: string, count: number): number {
  if (count <= 0) return 0
  let seen = 0
  for (let i = 0; i < text.length; i += 1) {
    if (text[i] >= '0' && text[i] <= '9') {
      seen += 1
      if (seen === count) return i + 1
    }
  }
  return text.length
}

function PriceFieldComponent(props: NumberFieldClientProps) {
  const { field, onChange: onChangeFromProps, path: pathFromProps, readOnly, validate } = props
  const {
    admin: { className, description, placeholder: placeholderFromProps } = {},
    label,
    localized,
    required,
  } = field
  const { i18n } = useTranslation()

  const memoizedValidate = useCallback<Validate>(
    (value, options) => {
      if (typeof validate === 'function') {
        return validate(value as number, { ...options, required } as Parameters<typeof validate>[1])
      }
      return true
    },
    [required, validate],
  )

  const { disabled, path, setValue, showError, value } = useField<number | null>({
    potentiallyStalePath: pathFromProps,
    validate: memoizedValidate,
  })

  const numeric = typeof value === 'number' && Number.isFinite(value) ? Math.trunc(value) : null
  const [display, setDisplay] = useState(() => formatDigits(numeric == null ? '' : String(numeric)))
  const focused = useRef(false)
  const inputRef = useRef<HTMLInputElement>(null)

  // 文档加载完成、外部重置或级联清空时同步显示值；用户正在输入时不要抢光标。
  useEffect(() => {
    if (focused.current) return
    setDisplay(formatDigits(numeric == null ? '' : String(numeric)))
  }, [numeric])

  const handleChange = (event: React.ChangeEvent<HTMLInputElement>) => {
    const input = event.target
    const raw = input.value
    const caret = input.selectionStart ?? raw.length
    const digitsBeforeCaret = toDigits(raw.slice(0, caret)).length
    const digits = toDigits(raw)

    setDisplay(formatDigits(digits))
    const next = digits === '' ? null : Number(digits)
    onChangeFromProps?.(next as number)
    setValue(next)

    window.requestAnimationFrame(() => {
      const el = inputRef.current
      if (!el) return
      const position = caretForDigitCount(el.value, digitsBeforeCaret)
      el.setSelectionRange(position, position)
    })
  }

  const styles = useMemo(
    () => ({
      ...(field.admin?.style ?? {}),
      ...(field.admin?.width ? { '--field-width': field.admin.width } : { flex: '1 1 auto' }),
      ...(field.admin?.style?.flex ? { flex: field.admin.style.flex } : {}),
    }),
    [field.admin?.style, field.admin?.width],
  )
  const placeholder = placeholderFromProps
    ? (getTranslation(placeholderFromProps as StaticLabel, i18n) as string)
    : undefined
  const descriptionText = description ? (getTranslation(description as StaticLabel, i18n) as string) : undefined
  const inputId = `field-${path.replace(/\./g, '__')}`

  return (
    <div
      className={[fieldBaseClass, 'number', className, showError && 'error', (readOnly || disabled) && 'read-only']
        .filter(Boolean)
        .join(' ')}
      style={styles}
    >
      <FieldLabel label={label} localized={localized} path={path} required={required} />
      <div className={`${fieldBaseClass}__wrap`}>
        <FieldError path={path} showError={showError} />
        <div>
          <input
            autoComplete="off"
            className="admin-price-field__input"
            disabled={readOnly || disabled}
            id={inputId}
            inputMode="numeric"
            name={path}
            onBlur={() => {
              focused.current = false
            }}
            onChange={handleChange}
            onFocus={() => {
              focused.current = true
            }}
            onWheel={(event) => {
              // 与原生 number 字段一致：滚轮滑过输入框时不误改数值。
              ;(event.target as HTMLInputElement).blur()
            }}
            placeholder={placeholder}
            ref={inputRef}
            type="text"
            value={display}
          />
        </div>
        <FieldDescription description={descriptionText} path={path} />
      </div>
    </div>
  )
}

export const PriceField = withCondition(PriceFieldComponent)
