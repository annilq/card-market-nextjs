export interface LinkCandidate {
  cardId: number
  name: string
  code: string | null
  price: number | null
  score: number
}

export interface LinkedCardSummary {
  id: number
  name: string
  code: string | null
  price: number | null
}

export interface MarketObservationRow {
  id: number
  sourceName: string
  sourceType: string
  sourceUrl: string
  publishedAt: string | null
  syncedAt: string | null
  cardName: string | null
  collectorNo: string | null
  setCode: string | null
  series: string | null
  rarity: string | null
  language: string | null
  condition: string | null
  price: number | null
  priceType: string
  currency: string
  matchDecision: string
  matchScore: number | null
  matchMargin: number | null
  cardLinkSource: string
  card: LinkedCardSummary | null
  candidates: LinkCandidate[]
}
