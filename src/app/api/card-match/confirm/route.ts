import { authorizeCardMatchRequest } from '@/lib/card-match-auth'
import { parseCardMatchConfirmRequest } from '@/lib/card-match'
import { confirmCardFingerprint } from '@/lib/card-match-library'
import { CARD_FINGERPRINT_VERSION } from '@/lib/card-image-fingerprint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function POST(request: Request): Promise<Response> {
  const denied = authorizeCardMatchRequest(request)
  if (denied) return denied
  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: '请求体不是有效 JSON' }, { status: 400 })
  }
  const parsed = parseCardMatchConfirmRequest(body)
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 })

  const result = await confirmCardFingerprint(
    parsed.request.cardId,
    parsed.request.fingerprint,
    request.url,
    parsed.request.attributeMarkers,
  )
  if (!result) return Response.json({ error: '卡牌不存在' }, { status: 404 })
  return Response.json({
    ok: true,
    algorithmVersion: CARD_FINGERPRINT_VERSION,
    card: result.card,
    added: result.added,
    replacedCardIds: result.replacedCardIds,
    boundAttributes: result.boundAttributes,
  })
}
