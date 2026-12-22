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
  /** 完整编号（系列码 + 收藏编号）完全一致时为 true；仅作展示兼容，编号不是唯一标识。 */
  codeMatch: boolean | null
  /** 编号相似度 0..1；不同系列的相同收藏编号只得到部分相似度。 */
  codeSimilarity: number | null
  nameMatch: CardNameMatch
  seriesMatch: boolean | null
  rarityMatch: boolean | null
  /** 价格相似度 0..1，由价格比例换算；任一侧缺少有效价格时为 null。 */
  priceSimilarity: number | null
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
export const CARD_MATCH_CODE_CANDIDATE_SIMILARITY = 0.25
export const CARD_MATCH_CODE_STRONG_SIMILARITY = 0.8
export const CARD_MATCH_CODE_EXACT_SIMILARITY = 0.99

function round(value: number, digits = 3): number {
  const factor = 10 ** digits
  return Math.round(value * factor) / factor
}

export function resolveCardMatchImageUrl(
  imagePath: string | null | undefined,
  requestUrl: string,
  publicBaseUrl: string | null | undefined = process.env.SITE_URL,
): string | null {
  const path = imagePath?.trim()
  if (!path) return null
  const configuredOrigin = publicBaseUrl?.trim()
  const baseUrl = configuredOrigin ? safeOrigin(configuredOrigin) : null
  try {
    return new URL(path, baseUrl ?? requestUrl).toString()
  } catch {
    return path
  }
}

function safeOrigin(raw: string): string | null {
  try {
    return new URL(raw).origin
  } catch {
    return null
  }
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

interface ParsedCardCode {
  full: string
  set: string | null
  collector: string | null
}

function parseCardCode(cardCodeRaw: string | null): ParsedCardCode | null {
  const full = compactMatchCode(cardCodeRaw)
  if (full === null) return null
  const normalized = cardCodeRaw!.normalize('NFKC').trim().toUpperCase()
  const tokens = normalized.split(/\s+/).filter((token) => token !== '')
  if (tokens.length >= 2) {
    const collector = compactMatchCode(tokens[tokens.length - 1])
    const set = compactMatchCode(tokens.slice(0, -1).join(''))
    return { full, set, collector }
  }
  return { full, set: null, collector: null }
}

function bigramDice(left: string, right: string): number {
  if (left === right) return 1
  if (left.length < 2 || right.length < 2) return 0
  const leftBigrams = new Map<string, number>()
  for (let i = 0; i < left.length - 1; i += 1) {
    const gram = left.slice(i, i + 2)
    leftBigrams.set(gram, (leftBigrams.get(gram) ?? 0) + 1)
  }
  let overlap = 0
  for (let i = 0; i < right.length - 1; i += 1) {
    const gram = right.slice(i, i + 2)
    const remaining = leftBigrams.get(gram) ?? 0
    if (remaining > 0) {
      overlap += 1
      leftBigrams.set(gram, remaining - 1)
    }
  }
  return (2 * overlap) / (left.length - 1 + (right.length - 1))
}

interface CodeComparison {
  exact: boolean | null
  similarity: number | null
}

function compareCardCode(
  attributes: CardMatchAttributes,
  cardCodeRaw: string | null,
): CodeComparison {
  const queryCollector = compactMatchCode(attributes.collectorNo)
  const parsedCard = parseCardCode(cardCodeRaw)
  if (queryCollector === null || parsedCard === null) return { exact: null, similarity: null }
  const querySet = compactMatchCode(attributes.setCode)
  const cardFull = parsedCard.full
  const exact =
    queryCollector === cardFull ||
    (querySet !== null && `${querySet}${queryCollector}` === cardFull)
  if (exact) return { exact: true, similarity: 1 }

  const collectorMatches =
    parsedCard.collector !== null
      ? queryCollector === parsedCard.collector
      : cardFull.endsWith(queryCollector)
  const setMatches =
    querySet === null
      ? null
      : parsedCard.set !== null
        ? querySet === parsedCard.set
        : cardFull.startsWith(querySet)

  if (collectorMatches) {
    // 收藏编号相同只说明可能是同编号的另一系列 / 另一卡包，不能当作唯一身份。
    if (querySet !== null && setMatches === false) return { exact: false, similarity: 0.25 }
    if (querySet !== null && setMatches === true) return { exact: false, similarity: 0.98 }
    if (querySet !== null) return { exact: false, similarity: 0.85 }
    return { exact: false, similarity: 0.8 }
  }

  if (setMatches === true) {
    const cardCollector = parsedCard.collector ?? cardFull
    const partial = 0.1 + 0.25 * bigramDice(queryCollector, cardCollector)
    return { exact: false, similarity: round(Math.min(0.4, partial), 3) }
  }

  const composite = querySet === null ? queryCollector : `${querySet}${queryCollector}`
  const fallback = round(Math.min(0.15, 0.15 * bigramDice(composite, cardFull)), 3)
  return { exact: false, similarity: fallback }
}

interface MatchFactorResult {
  score: number
  factors: CardMatchFactors
  priceCheck: CardPriceCheck | null
}

function buildAttributeFactors(
  attributes: CardMatchAttributes,
  card: CardLibraryEntry,
): MatchFactorResult {
  const code = compareCardCode(attributes, card.code)
  const codeMatch = code.exact
  const codeSimilarity = code.similarity
  const nameMatch = detectNameMatch(attributes, card.name)
  const seriesMatch = detectLabelMatch(attributes.series, card.seriesName)
  const rarityMatch = detectLabelMatch(attributes.rarityNormalized ?? attributes.rarity, card.rarityName)
  let attributeScore = (codeSimilarity ?? 0) * 0.7
  if (nameMatch === 'exact') attributeScore += 0.3
  else if (nameMatch === 'partial') attributeScore += 0.15
  if (seriesMatch === true) attributeScore += 0.08
  if (rarityMatch === true) attributeScore += 0.07
  attributeScore = Math.min(1, attributeScore)
  const priceCheck = buildPriceCheck(attributes, card.price)
  return {
    score: attributeScore,
    factors: {
      codeMatch,
      codeSimilarity: codeSimilarity === null ? null : round(codeSimilarity),
      nameMatch,
      seriesMatch,
      rarityMatch,
      priceSimilarity: priceCheck ? round(1 / priceCheck.ratio) : null,
    },
    priceCheck,
  }
}

function combineMatchScore(
  visualScore: number | null,
  attributeScore: number,
  priceSimilarity: number | null,
): number {
  if (priceSimilarity === null) {
    return round(visualScore === null ? attributeScore : visualScore * 0.8 + attributeScore * 0.2)
  }
  if (visualScore === null) return round(attributeScore * 0.95 + priceSimilarity * 0.05)
  return round(visualScore * 0.75 + attributeScore * 0.2 + priceSimilarity * 0.05)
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
  const note =
    status === 'far'
      ? '价格差异超过 3×，可能是初版 / 复刻或不同版本，需要人工确认'
      : status === 'moderate'
        ? '价格差异较大，建议人工复核'
        : '价格接近'
  return { status, ratio, note }
}

function candidateCard(card: CardLibraryEntry): CardMatchCandidate['card'] {
  return {
    id: card.id,
    name: card.name,
    code: card.code,
    price: card.price,
    imageUrl: card.imageUrl,
    ipName: card.ipName,
    seriesName: card.seriesName,
    rarityName: card.rarityName,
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
    const codeSimilarity = attributeResult.factors.codeSimilarity
    const score = combineMatchScore(visualScore, attributeResult.score, attributeResult.factors.priceSimilarity)
    const codeStrongResembles =
      codeSimilarity !== null && codeSimilarity >= CARD_MATCH_CODE_STRONG_SIMILARITY
    const nameExact = attributeResult.factors.nameMatch === 'exact'
    // 视觉与编号必须一起看：编号完全一致但图面明显不同不能单独成为候选；图面接近但编号不同也不硬拒绝。
    const qualifies =
      visualScore >= CARD_MATCH_CANDIDATE_VISUAL_THRESHOLD ||
      (codeStrongResembles && visualScore >= 0.5) ||
      (nameExact && visualScore >= 0.6)
    if (!qualifies) continue
    scored.push({
      card: candidateCard(card),
      score: round(score),
      visualScore: round(visualScore),
      attributeScore: round(attributeResult.score),
      similarity: bestSimilarity,
      factors: attributeResult.factors,
      priceCheck: attributeResult.priceCheck,
    })
  }
  scored.sort((a, b) => b.score - a.score || a.card.id - b.card.id)
  const top = scored[0] ?? null
  const second = scored[1] ?? null
  const margin = top && second ? round(top.score - second.score) : top ? 1 : 0
  let decision: CardMatchDecision = 'no_match'
  if (top) {
    const nameExact = top.factors.nameMatch === 'exact'
    const codeExact =
      top.factors.codeSimilarity !== null &&
      top.factors.codeSimilarity >= CARD_MATCH_CODE_EXACT_SIMILARITY
    const seriesContradicted = top.factors.seriesMatch === false
    const priceRequiresConfirmation = top.priceCheck?.status === 'far'
    const autoMatch =
      !priceRequiresConfirmation &&
      ((top.visualScore >= CARD_MATCH_AUTO_VISUAL_THRESHOLD && margin >= CARD_MATCH_AUTO_MARGIN) ||
        (top.visualScore >= 0.8 && codeExact && !seriesContradicted && margin >= 0.02) ||
        (top.visualScore >= 0.85 && nameExact && !seriesContradicted && margin >= 0.03))
    decision = autoMatch ? 'auto_match' : 'needs_review'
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
    const codeSimilarity = attributeResult.factors.codeSimilarity
    const codeResembles =
      codeSimilarity !== null && codeSimilarity >= CARD_MATCH_CODE_CANDIDATE_SIMILARITY
    if (!codeResembles && attributeResult.factors.nameMatch === null) continue
    scored.push({
      card: candidateCard(card),
      score: combineMatchScore(null, attributeResult.score, attributeResult.factors.priceSimilarity),
      visualScore: 0,
      attributeScore: round(attributeResult.score),
      similarity: { artPHash: 0, artDHash: 0, fullPHash: 0, color: 0 },
      factors: attributeResult.factors,
      priceCheck: attributeResult.priceCheck,
    })
  }
  scored.sort((a, b) => b.score - a.score || a.card.id - b.card.id)
  const top = scored[0] ?? null
  const second = scored[1] ?? null
  const margin = top && second ? round(top.score - second.score) : top ? 1 : 0
  let decision: CardMatchDecision = 'no_match'
  if (top) {
    const codeExact =
      top.factors.codeSimilarity !== null &&
      top.factors.codeSimilarity >= CARD_MATCH_CODE_EXACT_SIMILARITY
    const priceRequiresConfirmation = top.priceCheck?.status === 'far'
    const autoMatch =
      !priceRequiresConfirmation &&
      codeExact &&
      top.factors.nameMatch !== null &&
      top.factors.seriesMatch !== false &&
      margin >= 0.02
    decision = autoMatch ? 'auto_match' : 'needs_review'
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
