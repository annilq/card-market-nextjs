import { timingSafeEqual } from 'node:crypto'

import {
  CARD_MATCH_CANDIDATE_VISUAL_THRESHOLD,
  DEFAULT_CARD_MATCH_TUNING,
  matchCardAgainstLibrary,
  matchCardAttributesAgainstLibrary,
  parseCardMatchRequest,
  parseCardMatchTuning,
} from '@/lib/card-match'
import { loadCardMatchLibrary } from '@/lib/card-match-library'
import { CARD_FINGERPRINT_VERSION } from '@/lib/card-image-fingerprint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

function authorized(request: Request): Response | null {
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

export async function GET(request: Request): Promise<Response> {
  const denied = authorized(request)
  if (denied) return denied
  const library = await loadCardMatchLibrary(request.url)
  return Response.json({
    ok: true,
    algorithmVersion: CARD_FINGERPRINT_VERSION,
    visualThreshold: CARD_MATCH_CANDIDATE_VISUAL_THRESHOLD,
    tuning: DEFAULT_CARD_MATCH_TUNING,
    cards: library.length,
    cardsWithFingerprints: library.filter((entry) => entry.fingerprints.length > 0).length,
  })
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
  const parsed = parseCardMatchRequest(body)
  if (!parsed.ok) return Response.json({ error: parsed.error }, { status: 400 })
  const rawTuning = (body as Record<string, unknown>).tuning
  const parsedTuning = parseCardMatchTuning(rawTuning)
  if (!parsedTuning.ok) return Response.json({ error: parsedTuning.error }, { status: 400 })

  const library = await loadCardMatchLibrary(request.url)
  const results = parsed.items.map((item) =>
    item.fingerprint === null
      ? matchCardAttributesAgainstLibrary(item.attributes, library)
      : matchCardAgainstLibrary(
          { fingerprint: item.fingerprint, attributes: item.attributes },
          library,
          parsedTuning.tuning,
        ),
  )
  return Response.json({
    algorithmVersion: CARD_FINGERPRINT_VERSION,
    tuning: parsedTuning.tuning,
    library: {
      cards: library.length,
      cardsWithFingerprints: library.filter((entry) => entry.fingerprints.length > 0).length,
    },
    results,
  })
}
