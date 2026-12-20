import {
  compareCardImageFingerprints,
  CARD_FINGERPRINT_VERSION,
  isCardImageFingerprint,
  type CardImageFingerprint,
} from './card-image-fingerprint'

export interface CardMatchAttributes {
  cardName?: string | null
  cardNameNormalized?: string | null
  collectorNo?: string | null
  setCode?: string | null
  series?: string | null
  rarity?: string | null
  rarityNormalized?: string | null
  condition?: string | null
  price?: number | null
  priceType?: string | null
}

export interface CardMatchRequestItem {
  /** 无可用的卡面图片 / 指纹时传 null，退化为纯属性匹配。 */
  fingerprint: CardImageFingerprint | null
  attributes: CardMatchAttributes
}

export interface VisualCardMatchRequestItem extends CardMatchRequestItem {
  fingerprint: CardImageFingerprint
}

export interface CardLibraryEntry {
  id: number
  name: string
  code: string | null
  price: number | null
  imageUrl: string | null
  ipName: string | null
  seriesName: string | null
  rarityName: string | null
  fingerprints: CardImageFingerprint[]
}

export type CardNameMatch = 'exact' | 'partial' | null
export type CardMatchDecision = 'auto_match' | 'needs_review' | 'no_match'

export interface CardPriceCheck {
  status: 'close' | 'moderate' | 'far'
  ratio: number
  note: string
}

export interface CardMatchFactors {
  codeMatch: boolean | null
  nameMatch: CardNameMatch
  seriesMatch: boolean | null
  rarityMatch: boolean | null
  hardRejected: boolean
  rejectionReason: string | null
}

export interface CardMatchCandidate {
  card: {
    id: number
    name: string
    code: string | null
    price: number | null
    imageUrl: string | null
    ipName: string | null
    seriesName: string | null
    rarityName: string | null
  }
  score: number
  visualScore: number
  attributeScore: number
  similarity: {
    artPHash: number
    artDHash: number
    fullPHash: number
    color: number
  }
  factors: CardMatchFactors
  priceCheck: CardPriceCheck | null
}

export interface CardMatchResult {
  decision: CardMatchDecision
  top: CardMatchCandidate | null
  margin: number
  candidates: CardMatchCandidate[]
  algorithmVersion: string
}

export const CARD_MATCH_CANDIDATE_VISUAL_THRESHOLD = 0.78
export const CARD_MATCH_AUTO_VISUAL_THRESHOLD = 0.9
export const CARD_MATCH_AUTO_MARGIN = 0.04

function round(value: number, digits = 3): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

export function normalizeMatchCode(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  const normalized = raw.normalize('NFKC').trim().toUpperCase().replace(/\s+/g, '')
  if (normalized === '') return null
  const noMatch = /^NO\.?(\d+)$/.exec(normalized)
  if (noMatch?.[1]) return `NO.${noMatch[1]}`
  if (normalized === '-' || normalized === 'なし' || normalized === '无') return null
  return normalized
}

export function normalizeMatchName(raw: string | null | undefined): string | null {
  if (typeof raw !== 'string') return null
  const normalized = raw
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s・·.,，。!！?？'"“”‘’()（）[\]【】「」『』\-_/\\:：]/g, '')
  return normalized === '' ? null : normalized
}

function detectNameMatch(attributes: CardMatchAttributes, cardName: string): CardNameMatch {
  const card = normalizeMatchName(cardName)
  if (!card) return null
  const candidates = [attributes.cardName, attributes.cardNameNormalized]
    .map(normalizeMatchName)
    .filter((value): value is string => value !== null)
  if (candidates.length === 0) return null
  for (const candidate of candidates) {
    if (candidate === card) return 'exact'
  }
  for (const candidate of candidates) {
    if (candidate.length >= 2 && card.length >= 2 && (candidate.includes(card) || card.includes(candidate))) {
      return 'partial'
    }
  }
  return null
}

function detectLabelMatch(
  left: string | null | undefined,
  right: string | null | undefined,
): boolean | null {
  const a = normalizeMatchName(left)
  const b = normalizeMatchName(right)
  if (a === null || b === null) return null
  return a === b || a.includes(b) || b.includes(a)
}

function compactMatchCode(raw: string | null | undefined): string | null {
  const normalized = normalizeMatchCode(raw)
  return normalized === null ? null : normalized.replace(/[-_]/g, '')
}

function detectCodeMatch(
  attributes: CardMatchAttributes,
  cardCodeRaw: string | null,
): boolean | null {
  const queryCode = compactMatchCode(attributes.collectorNo)
  const cardCode = compactMatchCode(cardCodeRaw)
  if (queryCode === null || cardCode === null) return null
  if (queryCode === cardCode) return true
  // 采集端 attributes 常把 setCode 与 collectorNo 分开放置，而卡牌 code 是合写形式（如 CP6 094/087）。
  const setCode = compactMatchCode(attributes.setCode)
  if (setCode !== null && !queryCode.startsWith(setCode)) {
    return `${setCode}${queryCode}` === cardCode
  }
  return false
}

function buildAttributeFactors(
  attributes: CardMatchAttributes,
  card: CardLibraryEntry,
): { score: number; factors: CardMatchFactors } {
  const codeMatch = detectCodeMatch(attributes, card.code)
  const nameMatch = detectNameMatch(attributes, card.name)
  const seriesMatch = detectLabelMatch(attributes.series, card.seriesName)
  const rarityMatch = detectLabelMatch(attributes.rarityNormalized ?? attributes.rarity, card.rarityName)
  let attributeScore = 0
  if (codeMatch === true) attributeScore += 0.7
  if (nameMatch === 'exact') attributeScore += 0.3
  else if (nameMatch === 'partial') attributeScore += 0.15
  if (codeMatch !== true && nameMatch === null) {
    if (seriesMatch === true) attributeScore += 0.08
    if (rarityMatch === true) attributeScore += 0.07
  }
  attributeScore = Math.min(1, attributeScore)
  const hardRejected = codeMatch === false
  return {
    score: attributeScore,
    factors: {
      codeMatch,
      nameMatch,
      seriesMatch,
      rarityMatch,
      hardRejected,
      rejectionReason: hardRejected ? '编号不一致' : null,
    },
  }
}

function buildPriceCheck(
  attributes: CardMatchAttributes,
  cardPrice: number | null,
): CardPriceCheck | null {
  const queryPrice = attributes.price
  if (typeof queryPrice !== 'number' || !Number.isFinite(queryPrice) || queryPrice <= 0) return null
  if (typeof cardPrice !== 'number' || !Number.isFinite(cardPrice) || cardPrice <= 0) return null
  const ratio = round(Math.max(queryPrice, cardPrice) / Math.min(queryPrice, cardPrice), 2)
  const status: CardPriceCheck['status'] = ratio <= 1.5 ? 'close' : ratio <= 3 ? 'moderate' : 'far'
  return {
    status,
    ratio,
    note: '价格差异仅用于异常提示，不参与卡牌身份判定',
  }
}

export function matchCardAgainstLibrary(
  request: VisualCardMatchRequestItem,
  library: readonly CardLibraryEntry[],
): CardMatchResult {
  const scored: CardMatchCandidate[] = []
  for (const card of library) {
    if (card.fingerprints.length === 0) continue
    let bestSimilarity: CardMatchCandidate['similarity'] | null = null
    let bestVisual = -1
    for (const fingerprint of card.fingerprints) {
      const similarity = compareCardImageFingerprints(request.fingerprint, fingerprint)
      if (similarity.score > bestVisual) {
        bestVisual = similarity.score
        bestSimilarity = {
          artPHash: round(similarity.artPHash),
          artDHash: round(similarity.artDHash),
          fullPHash: round(similarity.fullPHash),
          color: round(similarity.color),
        }
      }
    }
    if (bestSimilarity === null) continue
    const visualScore = Math.max(0, bestVisual)
    const attributeResult = buildAttributeFactors(request.attributes, card)
    let score = visualScore * 0.8 + attributeResult.score * 0.2
    if (attributeResult.factors.hardRejected) score *= 0.6
    const qualifies =
      visualScore >= CARD_MATCH_CANDIDATE_VISUAL_THRESHOLD ||
      attributeResult.factors.codeMatch === true ||
      (attributeResult.factors.nameMatch === 'exact' && visualScore >= 0.6)
    if (!qualifies) continue
    scored.push({
      card: {
        id: card.id,
        name: card.name,
        code: card.code,
        price: card.price,
        imageUrl: card.imageUrl,
        ipName: card.ipName,
        seriesName: card.seriesName,
        rarityName: card.rarityName,
      },
      score: round(score),
      visualScore: round(visualScore),
      attributeScore: round(attributeResult.score),
      similarity: bestSimilarity,
      factors: attributeResult.factors,
      priceCheck: buildPriceCheck(request.attributes, card.price),
    })
  }
  scored.sort((a, b) => b.score - a.score || a.card.id - b.card.id)
  const top = scored[0] ?? null
  const second = scored[1] ?? null
  const margin = top && second ? round(top.score - second.score) : top ? 1 : 0
  let decision: CardMatchDecision = 'no_match'
  if (top) {
    const codeMatch = top.factors.codeMatch === true
    const nameExact = top.factors.nameMatch === 'exact'
    const autoMatch =
      !top.factors.hardRejected &&
      ((top.visualScore >= CARD_MATCH_AUTO_VISUAL_THRESHOLD && margin >= CARD_MATCH_AUTO_MARGIN) ||
        (top.visualScore >= 0.8 && codeMatch && margin >= 0.02) ||
        (top.visualScore >= 0.85 && nameExact && margin >= 0.03))
    if (autoMatch) decision = 'auto_match'
    else if (
      top.visualScore >= CARD_MATCH_CANDIDATE_VISUAL_THRESHOLD ||
      codeMatch ||
      (nameExact && top.visualScore >= 0.6)
    ) {
      decision = 'needs_review'
    }
  }
  return {
    decision,
    top,
    margin,
    candidates: scored.slice(0, 5),
    algorithmVersion: CARD_FINGERPRINT_VERSION,
  }
}

export function matchCardAttributesAgainstLibrary(
  attributes: CardMatchAttributes,
  library: readonly CardLibraryEntry[],
): CardMatchResult {
  const scored: CardMatchCandidate[] = []
  for (const card of library) {
    const attributeResult = buildAttributeFactors(attributes, card)
    if (attributeResult.factors.codeMatch !== true && attributeResult.factors.nameMatch === null) continue
    scored.push({
      card: {
        id: card.id,
        name: card.name,
        code: card.code,
        price: card.price,
        imageUrl: card.imageUrl,
        ipName: card.ipName,
        seriesName: card.seriesName,
        rarityName: card.rarityName,
      },
      score: round(attributeResult.score),
      visualScore: 0,
      attributeScore: round(attributeResult.score),
      similarity: { artPHash: 0, artDHash: 0, fullPHash: 0, color: 0 },
      factors: attributeResult.factors,
      priceCheck: buildPriceCheck(attributes, card.price),
    })
  }
  scored.sort((a, b) => b.score - a.score || a.card.id - b.card.id)
  const top = scored[0] ?? null
  const second = scored[1] ?? null
  const margin = top && second ? round(top.score - second.score) : top ? 1 : 0
  let decision: CardMatchDecision = 'no_match'
  if (top) {
    const autoMatch =
      !top.factors.hardRejected &&
      top.factors.codeMatch === true &&
      top.factors.nameMatch !== null &&
      margin >= 0.02
    if (autoMatch) decision = 'auto_match'
    else if (top.factors.codeMatch === true || top.factors.nameMatch !== null) decision = 'needs_review'
  }
  return {
    decision,
    top,
    margin,
    candidates: scored.slice(0, 5),
    algorithmVersion: CARD_FINGERPRINT_VERSION,
  }
}

export function parseCardMatchRequest(body: unknown): {
  ok: true
  items: CardMatchRequestItem[]
} | { ok: false; error: string } {
  if (!body || typeof body !== 'object') return { ok: false, error: '请求体必须是 JSON 对象' }
  const rawItems = (body as { items?: unknown }).items
  if (!Array.isArray(rawItems)) return { ok: false, error: 'items 必须是数组' }
  if (rawItems.length === 0) return { ok: false, error: 'items 不能为空' }
  if (rawItems.length > 100) return { ok: false, error: 'items 一次最多 100 条' }
  const items: CardMatchRequestItem[] = []
  for (let i = 0; i < rawItems.length; i += 1) {
    const raw = rawItems[i]
    if (!raw || typeof raw !== 'object') return { ok: false, error: `items[${i}] 必须是对象` }
    const record = raw as Record<string, unknown>
    let fingerprint: CardImageFingerprint | null = null
    if (record.fingerprint !== null && record.fingerprint !== undefined) {
      if (!isCardImageFingerprint(record.fingerprint)) {
        return { ok: false, error: `items[${i}].fingerprint 格式无效` }
      }
      if (record.fingerprint.version !== CARD_FINGERPRINT_VERSION) {
        return {
          ok: false,
          error: `items[${i}].fingerprint.version 不受支持：${record.fingerprint.version}`,
        }
      }
      fingerprint = record.fingerprint
    }
    if (record.attributes == null || typeof record.attributes !== 'object' || Array.isArray(record.attributes)) {
      return { ok: false, error: `items[${i}].attributes 必须是对象` }
    }
    items.push({
      fingerprint,
      attributes: record.attributes as CardMatchAttributes,
    })
  }
  return { ok: true, items }
}
