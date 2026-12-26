import {
  compareCardImageFingerprints,
  CARD_FINGERPRINT_VERSION,
  isCardImageFingerprint,
  type CardImageFingerprint,
} from './card-image-fingerprint'
import {
  createCardAttributeFingerprint,
  normalizeAttributeText,
  normalizeCardAttributeMarker,
  type CardAttributeDimension,
  type CardAttributeFingerprint,
  type CardAttributeMarkerFingerprint,
  type CardConfirmedAttributeBinding,
} from './card-attribute-fingerprint'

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
}

export interface CardMatchRequestItem {
  /** 无可用的卡面图片 / 指纹时传 null，退化为纯属性匹配。 */
  fingerprint: CardImageFingerprint | null
  attributes: CardMatchAttributes
  /** 从卡牌下方提取的标识指纹（PSA / 未開封 / 系列等），与图片指纹一起参与匹配。 */
  attributeMarkers?: CardAttributeMarkerFingerprint[]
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
  cardStatusName?: string | null
  subSeriesName?: string | null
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
  /** 下方卡牌状态标识（如 PSA / 未開封 / 裸卡）与卡牌库 cardStatus 的匹配结果。 */
  cardStatusMatch?: boolean | null
  /** 所有可比较的标识（卡牌状态 / 系列）是否与卡牌库属性一致。 */
  markerMatch?: boolean | null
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
    cardStatusName?: string | null
    subSeriesName?: string | null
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
export const CARD_MATCH_VISUAL_WEIGHT = 0.9
export const CARD_MATCH_PRICE_WEIGHT = 0.1
/** 未确认映射时，下方标识与库属性一致带来的小幅排序加成。 */
export const CARD_MATCH_MARKER_WEIGHT = 0.05
export const CARD_MATCH_CODE_CANDIDATE_SIMILARITY = 0.25
export const CARD_MATCH_CODE_STRONG_SIMILARITY = 0.8
export const CARD_MATCH_CODE_EXACT_SIMILARITY = 0.99

export interface CardMatchTuning {
  /** 进入候选列表所需的最低图片指纹相似度。 */
  candidateVisualThreshold: number
  /** 自动匹配所需的最低图片指纹相似度。 */
  autoVisualThreshold: number
  /** 第一名与第二名总分差达到该值才允许自动匹配。 */
  autoMargin: number
  /** 总分中图片相似度的相对权重。 */
  visualWeight: number
  /** 总分中价格相似度的相对权重。 */
  priceWeight: number
}

export const DEFAULT_CARD_MATCH_TUNING: CardMatchTuning = {
  candidateVisualThreshold: CARD_MATCH_CANDIDATE_VISUAL_THRESHOLD,
  autoVisualThreshold: CARD_MATCH_AUTO_VISUAL_THRESHOLD,
  autoMargin: CARD_MATCH_AUTO_MARGIN,
  visualWeight: CARD_MATCH_VISUAL_WEIGHT,
  priceWeight: CARD_MATCH_PRICE_WEIGHT,
}

function tuningNumber(raw: unknown, key: keyof CardMatchTuning): number | string {
  if (raw === undefined || raw === null) return DEFAULT_CARD_MATCH_TUNING[key]
  if (typeof raw !== 'number' || !Number.isFinite(raw)) return `${key} 必须是有效数字`
  return raw
}

export function parseCardMatchTuning(
  raw: unknown,
): { ok: true; tuning: CardMatchTuning } | { ok: false; error: string } {
  if (raw === undefined || raw === null) {
    return { ok: true, tuning: { ...DEFAULT_CARD_MATCH_TUNING } }
  }
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'tuning 必须是对象' }
  }
  const record = raw as Record<string, unknown>
  const values: Partial<Record<keyof CardMatchTuning, number>> = {}
  for (const key of Object.keys(DEFAULT_CARD_MATCH_TUNING) as Array<keyof CardMatchTuning>) {
    const parsed = tuningNumber(record[key], key)
    if (typeof parsed === 'string') return { ok: false, error: parsed }
    values[key] = parsed
  }
  const tuning: CardMatchTuning = {
    candidateVisualThreshold: values.candidateVisualThreshold!,
    autoVisualThreshold: values.autoVisualThreshold!,
    autoMargin: values.autoMargin!,
    visualWeight: values.visualWeight!,
    priceWeight: values.priceWeight!,
  }
  for (const [key, value] of Object.entries(tuning) as Array<[keyof CardMatchTuning, number]>) {
    if (value < 0 || value > 1) {
      return { ok: false, error: `${key} 必须在 0 到 1 之间` }
    }
  }
  if (tuning.autoVisualThreshold < tuning.candidateVisualThreshold) {
    return { ok: false, error: 'autoVisualThreshold 不能低于 candidateVisualThreshold' }
  }
  if (tuning.visualWeight + tuning.priceWeight <= 0) {
    return { ok: false, error: 'visualWeight 与 priceWeight 不能同时为 0' }
  }
  return { ok: true, tuning }
}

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

/**
 * 图片指纹相似度与价格相似度合成总分；当草稿带有下方标识指纹时，
 * 标识与库属性的一致性以较小权重一起归一化计入总分。
 */
function combineMatchScore(
  visualScore: number | null,
  priceSimilarity: number | null,
  tuning: CardMatchTuning,
  markerScore: number | null = null,
): number {
  if (visualScore === null) return 0
  if (markerScore === null) {
    if (priceSimilarity === null) return round(visualScore)
    const totalWeight = tuning.visualWeight + tuning.priceWeight
    if (totalWeight <= 0) return round(visualScore)
    return round(
      (visualScore * tuning.visualWeight + priceSimilarity * tuning.priceWeight) / totalWeight,
    )
  }
  const markerWeight = CARD_MATCH_MARKER_WEIGHT
  if (priceSimilarity === null) {
    const totalWeight = tuning.visualWeight + markerWeight
    if (totalWeight <= 0) return round(visualScore)
    return round(
      (visualScore * tuning.visualWeight + markerScore * markerWeight) / totalWeight,
    )
  }
  const totalWeight = tuning.visualWeight + tuning.priceWeight + markerWeight
  if (totalWeight <= 0) return round(visualScore)
  return round(
    (visualScore * tuning.visualWeight +
      priceSimilarity * tuning.priceWeight +
      markerScore * markerWeight) /
      totalWeight,
  )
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
    cardStatusName: card.cardStatusName ?? null,
    subSeriesName: card.subSeriesName ?? null,
  }
}

function cardAttributeValue(
  card: CardLibraryEntry,
  dimension: CardAttributeDimension,
): string | null {
  switch (dimension) {
    case 'ip':
      return card.ipName ?? null
    case 'cardStatus':
      return card.cardStatusName ?? null
    case 'series':
      return card.seriesName ?? null
    case 'subSeries':
      return card.subSeriesName ?? null
    case 'rarity':
      return card.rarityName ?? null
  }
}

function buildCardAttributeFingerprints(card: CardLibraryEntry): CardAttributeFingerprint[] {
  const result: CardAttributeFingerprint[] = []
  for (const dimension of ['ip', 'series', 'subSeries', 'rarity', 'cardStatus'] as const) {
    const value = cardAttributeValue(card, dimension)
    if (!value) continue
    const fingerprint = createCardAttributeFingerprint(dimension, value)
    if (fingerprint) result.push(fingerprint)
  }
  return result
}

interface ConfirmedMarkerAttributeMap {
  byMarkerKey: Map<string, Map<string, CardAttributeFingerprint>>
}

function buildConfirmedMarkerAttributeMap(
  bindings: readonly CardConfirmedAttributeBinding[],
): ConfirmedMarkerAttributeMap {
  const byMarkerKey = new Map<string, Map<string, CardAttributeFingerprint>>()
  for (const binding of bindings) {
    let attrs = byMarkerKey.get(binding.markerKey)
    if (!attrs) {
      attrs = new Map()
      byMarkerKey.set(binding.markerKey, attrs)
    }
    attrs.set(binding.attribute.key, binding.attribute)
  }
  return { byMarkerKey }
}

interface DimensionRequirement {
  keys: Set<string>
  markers: CardAttributeMarkerFingerprint[]
}

interface MarkerRequirements {
  byDimension: Map<CardAttributeDimension, DimensionRequirement>
}

function resolveMarkerRequirements(
  markers: readonly CardAttributeMarkerFingerprint[],
  map: ConfirmedMarkerAttributeMap,
): MarkerRequirements {
  const byDimension = new Map<CardAttributeDimension, DimensionRequirement>()
  for (const marker of markers) {
    const attrs = map.byMarkerKey.get(marker.key)
    if (!attrs) continue
    for (const attr of attrs.values()) {
      let requirement = byDimension.get(attr.dimension)
      if (!requirement) {
        requirement = { keys: new Set(), markers: [] }
        byDimension.set(attr.dimension, requirement)
      }
      requirement.keys.add(attr.key)
      if (!requirement.markers.some((entry) => entry.key === marker.key)) {
        requirement.markers.push(marker)
      }
    }
  }
  return { byDimension }
}

function cardSatisfiesRequirements(card: CardLibraryEntry, requirements: MarkerRequirements): boolean {
  if (requirements.byDimension.size === 0) return true
  const cardAttributes = buildCardAttributeFingerprints(card)
  for (const [dimension, requirement] of requirements.byDimension) {
    const cardAttribute = cardAttributes.find((entry) => entry.dimension === dimension)
    if (cardAttribute && requirement.keys.has(cardAttribute.key)) continue
    // 同一语义标识可能对应多个库属性值（例如「未開封」同时有プロモ未開封 / 未開封ボックス），
    // 精确属性指纹未命中时再按标识语义兜底，避免误杀同一标识的其它库属性值。
    const cardValue = cardAttributeValue(card, dimension)
    const fallbackMatch =
      dimension === 'cardStatus' &&
      cardValue !== null &&
      requirement.markers.some(
        (marker) => markerMatchesAttributeValue(marker, cardValue) === true,
      )
    if (!fallbackMatch) return false
  }
  return true
}

function markerMatchesAttributeValue(
  marker: CardAttributeMarkerFingerprint,
  attributeValue: string,
): boolean | null {
  if (marker.dimension === null) return null
  const normalized = normalizeAttributeText(attributeValue)
  if (normalized === '') return null
  if (marker.dimension === 'cardStatus') {
    switch (marker.canonical) {
      case 'psa':
        return (
          normalized.includes('psa') ||
          normalized.includes('鑑定') ||
          normalized.includes('鑑定品') ||
          normalized.includes('bgs') ||
          normalized.includes('cgc') ||
          normalized.includes('ars')
        )
      case 'unopened':
        return (
          normalized.includes('未開封') ||
          normalized.includes('未开封') ||
          normalized.includes('未開') ||
          normalized.includes('unopened')
        )
      case 'raw':
        return (
          normalized.includes('シングル') ||
          normalized.includes('裸卡') ||
          normalized.includes('raw') ||
          normalized.includes('single')
        )
      case 'pack':
        return normalized.includes('パック') || normalized.includes('pack')
      default:
        return null
    }
  }
  if (marker.dimension === 'series') {
    if (normalized === marker.canonical) return true
    if (
      marker.canonical.length >= 2 &&
      (normalized.includes(marker.canonical) || marker.canonical.includes(normalized))
    ) {
      return true
    }
    return false
  }
  if (marker.dimension === 'rarity') {
    if (normalized === marker.canonical) return true
    const promoLike = (text: string): boolean => text.includes('promo') || text.includes('プロモ');
    if (promoLike(normalized) && promoLike(marker.canonical)) return true
    return false
  }
  if (marker.dimension === 'ip') {
    return (
      normalized === marker.canonical ||
      (marker.canonical.length >= 2 &&
        (normalized.includes(marker.canonical) || marker.canonical.includes(normalized)))
    )
  }
  return normalized === marker.canonical
}

interface MarkerEvaluation {
  score: number | null
  markerMatch: boolean | null
  cardStatusMatch: boolean | null
}

function evaluateMarkers(
  card: CardLibraryEntry,
  markers: readonly CardAttributeMarkerFingerprint[],
): MarkerEvaluation {
  let evaluated = 0
  let matched = 0
  let statusEvaluated = 0
  let statusMatched = 0
  for (const marker of markers) {
    if (marker.dimension === null) continue
    const value = cardAttributeValue(card, marker.dimension)
    if (!value) continue
    const match = markerMatchesAttributeValue(marker, value)
    if (match === null) continue
    evaluated += 1
    if (match) matched += 1
    if (marker.dimension === 'cardStatus') {
      statusEvaluated += 1
      if (match) statusMatched += 1
    }
  }
  return {
    score: evaluated > 0 ? matched / evaluated : null,
    markerMatch: evaluated > 0 ? matched === evaluated : null,
    cardStatusMatch: statusEvaluated > 0 ? statusMatched === statusEvaluated : null,
  }
}

export function matchCardAgainstLibrary(
  request: VisualCardMatchRequestItem,
  library: readonly CardLibraryEntry[],
  tuningInput?: Partial<CardMatchTuning>,
  attributeBindings: readonly CardConfirmedAttributeBinding[] = [],
): CardMatchResult {
  const tuning: CardMatchTuning = { ...DEFAULT_CARD_MATCH_TUNING, ...(tuningInput ?? {}) }
  const markers = request.attributeMarkers ?? []
  const confirmedMap = buildConfirmedMarkerAttributeMap(attributeBindings)
  const requirements = resolveMarkerRequirements(markers, confirmedMap)
  const scored: CardMatchCandidate[] = []
  for (const card of library) {
    if (card.fingerprints.length === 0) continue
    if (!cardSatisfiesRequirements(card, requirements)) continue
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
    const markerResult = evaluateMarkers(card, markers)
    const score = combineMatchScore(
      visualScore,
      attributeResult.factors.priceSimilarity,
      tuning,
      markerResult.score,
    )
    // 有图片指纹时，图片与下方标识指纹共同决定候选；已确认的标识映射会先过滤属性维度。
    const qualifies = visualScore >= tuning.candidateVisualThreshold
    if (!qualifies) continue
    scored.push({
      card: candidateCard(card),
      score: round(score),
      visualScore: round(visualScore),
      attributeScore:
        markerResult.score === null
          ? round(attributeResult.score)
          : round(markerResult.score),
      similarity: bestSimilarity,
      factors: {
        ...attributeResult.factors,
        cardStatusMatch: markerResult.cardStatusMatch,
        markerMatch: markerResult.markerMatch,
      },
      priceCheck: attributeResult.priceCheck,
    })
  }
  scored.sort((a, b) => {
    if (b.score !== a.score) return b.score - a.score
    if (markers.length > 0 && b.attributeScore !== a.attributeScore) {
      return b.attributeScore - a.attributeScore
    }
    return a.card.id - b.card.id
  })
  const top = scored[0] ?? null
  const second = scored[1] ?? null
  const margin = top && second ? round(top.score - second.score) : top ? 1 : 0
  let decision: CardMatchDecision = 'no_match'
  if (top) {
    const priceRequiresConfirmation = top.priceCheck?.status === 'far'
    const autoMatch =
      !priceRequiresConfirmation &&
      top.visualScore >= tuning.autoVisualThreshold &&
      margin >= tuning.autoMargin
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
  _attributes: CardMatchAttributes,
  _library: readonly CardLibraryEntry[],
): CardMatchResult {
  // 无卡面指纹的草稿不再使用属性匹配，统一返回无匹配。
  return {
    decision: 'no_match',
    top: null,
    margin: 0,
    candidates: [],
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
    let attributeMarkers: CardAttributeMarkerFingerprint[] = []
    if (record.attributeMarkers !== undefined) {
      if (!Array.isArray(record.attributeMarkers)) {
        return { ok: false, error: `items[${i}].attributeMarkers 必须是数组` }
      }
      if (record.attributeMarkers.length > 20) {
        return { ok: false, error: `items[${i}].attributeMarkers 一次最多 20 个` }
      }
      for (let j = 0; j < record.attributeMarkers.length; j += 1) {
        const marker = normalizeCardAttributeMarker(record.attributeMarkers[j])
        if (!marker) {
          return { ok: false, error: `items[${i}].attributeMarkers[${j}] 格式无效` }
        }
        attributeMarkers.push(marker)
      }
    }
    items.push({
      fingerprint,
      attributes: record.attributes as CardMatchAttributes,
      ...(attributeMarkers.length > 0 ? { attributeMarkers } : {}),
    })
  }
  return { ok: true, items }
}

export interface CardMatchConfirmRequest {
  cardId: number
  fingerprint: CardImageFingerprint
  attributeMarkers: CardAttributeMarkerFingerprint[]
}

export function parseCardMatchConfirmRequest(
  body: unknown,
): { ok: true; request: CardMatchConfirmRequest } | { ok: false; error: string } {
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    return { ok: false, error: '请求体必须是 JSON 对象' }
  }
  const record = body as Record<string, unknown>
  const rawCardId = record.cardId
  const cardId =
    typeof rawCardId === 'number'
      ? rawCardId
      : typeof rawCardId === 'string' && /^\d+$/.test(rawCardId.trim())
        ? Number(rawCardId.trim())
        : Number.NaN
  if (!Number.isInteger(cardId) || cardId <= 0) {
    return { ok: false, error: 'cardId 必须是正整数' }
  }
  if (!isCardImageFingerprint(record.fingerprint)) {
    return { ok: false, error: 'fingerprint 格式无效' }
  }
  if (record.fingerprint.version !== CARD_FINGERPRINT_VERSION) {
    return {
      ok: false,
      error: `fingerprint.version 不受支持：${record.fingerprint.version}`,
    }
  }
  const fingerprint = record.fingerprint
  let attributeMarkers: CardAttributeMarkerFingerprint[] = []
  if (record.attributeMarkers !== undefined) {
    if (!Array.isArray(record.attributeMarkers)) {
      return { ok: false, error: 'attributeMarkers 必须是数组' }
    }
    if (record.attributeMarkers.length > 20) {
      return { ok: false, error: 'attributeMarkers 一次最多 20 个' }
    }
    for (let i = 0; i < record.attributeMarkers.length; i += 1) {
      const marker = normalizeCardAttributeMarker(record.attributeMarkers[i])
      if (!marker) return { ok: false, error: `attributeMarkers[${i}] 格式无效` }
      attributeMarkers.push(marker)
    }
  }
  return {
    ok: true,
    request: {
      cardId,
      fingerprint: {
        version: fingerprint.version,
        artPHash: fingerprint.artPHash,
        artDHash: fingerprint.artDHash,
        fullPHash: fingerprint.fullPHash,
        palette: [...fingerprint.palette],
      },
      attributeMarkers,
    },
  }
}
