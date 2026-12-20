import { NextResponse } from 'next/server'

import { parsePositiveInteger, requireAdminModule } from '@/lib/admin-api-auth'
import { getPayloadClient } from '@/lib/payload'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

interface LinkRequestBody {
  cardId?: unknown
}

export async function POST(
  request: Request,
  { params }: { params: Promise<{ id: string }> },
): Promise<Response> {
  const payload = await getPayloadClient()
  const auth = await requireAdminModule(payload, request.headers, 'market-observations', 'update')
  if (!auth.ok) return auth.response

  const { id } = await params
  const observationId = parsePositiveInteger(id)
  if (observationId === null) {
    return NextResponse.json({ error: '无效的观测 ID' }, { status: 400 })
  }

  let body: LinkRequestBody
  try {
    body = (await request.json()) as LinkRequestBody
  } catch {
    return NextResponse.json({ error: '请求体不是有效 JSON' }, { status: 400 })
  }
  if (!body || typeof body !== 'object' || !Object.prototype.hasOwnProperty.call(body, 'cardId')) {
    return NextResponse.json({ error: '缺少 cardId' }, { status: 400 })
  }

  const rawCardId = body.cardId
  let cardId: number | null = null
  if (rawCardId !== null) {
    cardId = parsePositiveInteger(rawCardId)
    if (cardId === null) {
      return NextResponse.json({ error: 'cardId 必须是正整数或 null' }, { status: 400 })
    }
  }

  try {
    await payload.findByID({
      collection: 'market-observations',
      id: observationId,
      depth: 0,
      overrideAccess: true,
    })
  } catch {
    return NextResponse.json({ error: '观测不存在' }, { status: 404 })
  }

  if (cardId !== null) {
    try {
      await payload.findByID({ collection: 'cards', id: cardId, depth: 0, overrideAccess: true })
    } catch {
      return NextResponse.json({ error: '卡牌不存在' }, { status: 404 })
    }
  }

  // 不传 marketSync context：让 beforeChange hook 把 cardLinkSource 标成 manual，
  // 后续采集端重同步同一条观测时不会覆盖人工归属。
  const updated = await payload.update({
    collection: 'market-observations',
    id: observationId,
    data: {
      card: cardId,
      cardLinkSource: cardId !== null ? 'manual' : 'none',
    } as never,
    depth: 0,
    overrideAccess: true,
  })

  return NextResponse.json({
    ok: true,
    observation: {
      id: updated.id,
      card: cardId,
      cardLinkSource: cardId !== null ? 'manual' : 'none',
    },
  })
}
