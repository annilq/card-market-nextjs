import { timingSafeEqual } from 'node:crypto'

/** 校验采集项目调用的卡牌匹配接口 Bearer token；通过返回 null，否则返回错误响应。 */
export function authorizeCardMatchRequest(request: Request): Response | null {
  const expected = process.env.CARD_MATCH_TOKEN?.trim() ?? ''
  if (expected === '') {
    return Response.json(
      { error: '卡牌匹配接口未配置 CARD_MATCH_TOKEN' },
      { status: 503 },
    )
  }
  const header = request.headers.get('authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  const a = Buffer.from(token)
  const b = Buffer.from(expected)
  const match = a.length === b.length && timingSafeEqual(a, b)
  if (!match) {
    return Response.json({ error: '未授权' }, { status: 401 })
  }
  return null
}
