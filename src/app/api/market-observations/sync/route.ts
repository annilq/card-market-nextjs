import { timingSafeEqual } from 'node:crypto'

import { loadCardMatchLibrary } from '@/lib/card-match-library'
import { parseMarketSyncRequest, syncMarketObservations } from '@/lib/market-sync'
import { getPayloadClient } from '@/lib/payload'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function authorized(request: Request): Response | null {
  const expected = process.env.MARKET_SYNC_TOKEN?.trim() ?? ''
  if (expected === '') {
    return Response.json({ error: '行情同步接口未配置 MARKET_SYNC_TOKEN' }, { status: 503 })
  }
  const header = request.headers.get('authorization') ?? ''
  const token = header.startsWith('Bearer ') ? header.slice(7).trim() : ''
  const a = Buffer.from(token)
  const b = Buffer.from(expected)
  const match = a.length === b.length && timingSafeEqual(a, b)
  if (!match) return Response.json({ error: '未授权' }, { status: 401 })
  return null
}

export async function POST(request: Request): Promise<Response> {
  const denied = authorized(request)
  if (denied) return denied

  let body: unknown
  try {
    body = await request.json()
  } catch {
    return Response.json({ error: '请求体不是有效 JSON' }, { status: 400 })
  }

  const parsed = parseMarketSyncRequest(body)
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 })

  const [payload, library] = await Promise.all([
    getPayloadClient(),
    loadCardMatchLibrary(request.url),
  ])
  const result = await syncMarketObservations(payload, parsed.source, parsed.items, library)
  return Response.json(result)
}
