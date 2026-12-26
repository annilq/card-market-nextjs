import {
  CARD_MATCH_CANDIDATE_VISUAL_THRESHOLD,
  DEFAULT_CARD_MATCH_TUNING,
  matchCardAgainstLibrary,
  matchCardAttributesAgainstLibrary,
  parseCardMatchRequest,
  parseCardMatchTuning,
} from '@/lib/card-match'
import { authorizeCardMatchRequest } from '@/lib/card-match-auth'
import {
  loadCardMatchLibrary,
  loadCardMatchLibraryData,
} from '@/lib/card-match-library'
import { CARD_FINGERPRINT_VERSION } from '@/lib/card-image-fingerprint'

export const runtime = 'nodejs'
export const dynamic = 'force-dynamic'

export async function GET(request: Request): Promise<Response> {
  const denied = authorizeCardMatchRequest(request)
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
  const denied = authorizeCardMatchRequest(request)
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

  const { library, attributeBindings } = await loadCardMatchLibraryData(request.url)
  const results = parsed.items.map((item) =>
    item.fingerprint === null
      ? matchCardAttributesAgainstLibrary(item.attributes, library)
      : matchCardAgainstLibrary(
          {
            fingerprint: item.fingerprint,
            attributes: item.attributes,
            ...(item.attributeMarkers ? { attributeMarkers: item.attributeMarkers } : {}),
          },
          library,
          parsedTuning.tuning,
          attributeBindings,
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
