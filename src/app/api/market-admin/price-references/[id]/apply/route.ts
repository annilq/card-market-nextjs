import { NextResponse } from 'next/server'

import { parsePositiveInteger, requireAdminModule } from '@/lib/admin-api-auth'
import { invalidateCardMarketSummaryCache } from '@/lib/card-market-summary'
import { getPayloadClient } from '@/lib/payload'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

interface ApplyRequestBody {
  action?: unknown
  price?: unknown
  buyMark?: unknown
  confirmLarge?: unknown
}

interface PriceReferenceLike {
  id: number
  card?: unknown
  referencePrice?: unknown
  suggestedBuyMark?: unknown
  fluctuationLevel?: unknown
  requiresConfirmation?: unknown
  status?: unknown
}

interface CardLike {
  id: number
  price?: unknown
  isHighValue?: unknown
  isNoDeduction?: unknown
}

function relationId(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'number') {
    return (value as { id: number }).id
  }
  return null
}

function referenceCardId(reference: PriceReferenceLike): number[] {
  const id = relationId(reference.card)
  return id === null ? [] : [id]
}

function toPrice(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value) && value > 0 && value <= 1_000_000_000) {
    return value
  }
  if (typeof value === 'string' && /^\d+$/.test(value.trim())) {
    const parsed = Number(value.trim())
    return Number.isSafeInteger(parsed) && parsed > 0 && parsed <= 1_000_000_000 ? parsed : null
  }
  return null
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const payload = await getPayloadClient()
  const authRef = await requireAdminModule(payload, request.headers, 'price-references', 'update')
  if (!authRef.ok) return authRef.response

  const { id } = await params
  const referenceId = parsePositiveInteger(id)
  if (referenceId === null) {
    return NextResponse.json({ error: '无效的参考价 ID' }, { status: 400 })
  }

  let body: ApplyRequestBody
  try {
    body = (await request.json()) as ApplyRequestBody
  } catch {
    return NextResponse.json({ error: '请求体不是有效 JSON' }, { status: 400 })
  }
  if (!body || typeof body !== 'object' || (body.action !== 'approve' && body.action !== 'ignore')) {
    return NextResponse.json({ error: 'action 必须是 approve 或 ignore' }, { status: 400 })
  }

  let reference: PriceReferenceLike
  try {
    reference = (await payload.findByID({
      collection: 'price-references',
      id: referenceId,
      depth: 0,
      overrideAccess: true,
    })) as unknown as PriceReferenceLike
  } catch {
    return NextResponse.json({ error: '参考价记录不存在' }, { status: 404 })
  }
  if (reference.status !== 'pending') {
    return NextResponse.json({ error: '该参考价已审核，不能重复操作' }, { status: 409 })
  }

  const reviewerId = parsePositiveInteger(authRef.user.id)
  if (reviewerId === null) {
    return NextResponse.json({ error: '当前用户无法记录为审核人' }, { status: 400 })
  }
  const now = new Date().toISOString()

  if (body.action === 'ignore') {
    const updated = await payload.update({
      collection: 'price-references',
      id: referenceId,
      data: {
        status: 'ignored',
        reviewedBy: reviewerId,
        reviewedAt: now,
      } as never,
      depth: 0,
      overrideAccess: true,
    })
    invalidateCardMarketSummaryCache(referenceCardId(reference))
    return NextResponse.json({
      ok: true,
      reference: { id: updated.id, status: 'ignored' },
    })
  }

  const authCards = await requireAdminModule(payload, request.headers, 'cards', 'update')
  if (!authCards.ok) return authCards.response

  const needsConfirmation =
    reference.fluctuationLevel === 'large' || reference.requiresConfirmation === true
  if (needsConfirmation && body.confirmLarge !== true) {
    return NextResponse.json(
      { error: '存在大幅波动或规则兜底，必须显式确认后才能设价' },
      { status: 400 },
    )
  }

  const referencePrice = toPrice(reference.referencePrice)
  const requestedPrice =
    body.price === undefined || body.price === null || body.price === '' ? null : toPrice(body.price)
  if (body.price !== undefined && body.price !== null && body.price !== '' && requestedPrice === null) {
    return NextResponse.json({ error: '价格必须是正整数' }, { status: 400 })
  }
  const appliedPrice = requestedPrice ?? referencePrice
  if (appliedPrice === null) {
    return NextResponse.json({ error: '参考价为空，无法设价' }, { status: 400 })
  }

  const suggestedBuyMark = reference.suggestedBuyMark
  const rawBuyMark = body.buyMark === undefined || body.buyMark === null ? suggestedBuyMark : body.buyMark
  if (rawBuyMark !== 'high_value' && rawBuyMark !== 'no_deduction') {
    return NextResponse.json({ error: '买取标记必须是 high_value 或 no_deduction' }, { status: 400 })
  }
  const appliedIsHighValue = rawBuyMark === 'high_value'
  const appliedIsNoDeduction = rawBuyMark === 'no_deduction'

  const cardId = relationId(reference.card)
  if (cardId === null) {
    return NextResponse.json({ error: '参考价未关联卡牌' }, { status: 400 })
  }
  let card: CardLike
  try {
    card = (await payload.findByID({
      collection: 'cards',
      id: cardId,
      depth: 0,
      overrideAccess: true,
    })) as unknown as CardLike
  } catch {
    return NextResponse.json({ error: '关联卡牌不存在' }, { status: 404 })
  }

  const previousPrice = typeof card.price === 'number' ? card.price : null
  const previousIsHighValue = card.isHighValue === true
  const previousIsNoDeduction = card.isNoDeduction === true

  // 写回卡牌价格与互斥买取标记；清掉停止买取，确保三选一校验通过。
  await payload.update({
    collection: 'cards',
    id: cardId,
    data: {
      price: appliedPrice,
      isHighValue: appliedIsHighValue,
      isNoDeduction: appliedIsNoDeduction,
      stopBuyback: false,
    } as never,
    depth: 0,
    overrideAccess: true,
  })

  const updated = await payload.update({
    collection: 'price-references',
    id: referenceId,
    data: {
      status: 'approved',
      reviewedBy: reviewerId,
      reviewedAt: now,
      appliedPrice,
      appliedIsHighValue,
      appliedIsNoDeduction,
      previousPrice,
      previousIsHighValue,
      previousIsNoDeduction,
    } as never,
    depth: 0,
    overrideAccess: true,
  })
  invalidateCardMarketSummaryCache([cardId])

  return NextResponse.json({
    ok: true,
    reference: {
      id: updated.id,
      status: 'approved',
      appliedPrice,
      appliedIsHighValue,
      appliedIsNoDeduction,
    },
    card: {
      id: cardId,
      price: appliedPrice,
      isHighValue: appliedIsHighValue,
      isNoDeduction: appliedIsNoDeduction,
      stopBuyback: false,
    },
  })
}
