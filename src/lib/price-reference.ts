/**
 * 店铺买取定价规则（纯函数）。
 *
 * 规则来源：docs/specs/2026-12-18-external-market-reference-price.md
 *  - 市场价 M：大店（sourceType=market）同一价格类型观测的平均值。
 *  - 当地价 N：名古屋当地（sourceType=local）同一价格类型观测的最高价。
 *  - 只比较同一价格类型，买取 / 卖价 / 未标明不混用。
 */

export const DEFAULT_R2_MAX_GAP = 0.05
export const DEFAULT_FLUCTUATION_THRESHOLD = 0.2
export const JST_OFFSET_MS = 9 * 60 * 60 * 1000

export const PRICE_RULE_HITS = ['R1', 'R2', 'R3_R4', 'R5', 'R6'] as const
export type PriceRuleHit = (typeof PRICE_RULE_HITS)[number]

export const BUY_MARKS = ['high_value', 'no_deduction'] as const
export type BuyMark = (typeof BUY_MARKS)[number]

export const FLUCTUATION_LEVELS = ['normal', 'large'] as const
export type FluctuationLevel = (typeof FLUCTUATION_LEVELS)[number]

export const PRICE_REFERENCE_STATUSES = ['pending', 'approved', 'ignored'] as const
export type PriceReferenceStatus = (typeof PRICE_REFERENCE_STATUSES)[number]

export const PRICING_PRICE_TYPES = ['buyback', 'sale', 'unknown'] as const
export type PricingPriceType = (typeof PRICING_PRICE_TYPES)[number]

export interface PriceRuleConfig {
  /** R2 允许的当地价低于市场价的最大比例（0-1），默认 5%。 */
  r2MaxGap: number
  /** 波动幅度超过该比例（0-1）即判定为大幅波动，默认 20%。 */
  fluctuationThreshold: number
}

function parseRatio(raw: string | undefined, fallback: number): number {
  if (raw === undefined) return fallback
  const trimmed = raw.trim()
  if (trimmed === '') return fallback
  const parsed = Number(trimmed)
  if (!Number.isFinite(parsed) || parsed < 0 || parsed > 1) return fallback
  return parsed
}

export function readPriceRuleConfig(env: Record<string, string | undefined> = process.env): PriceRuleConfig {
  return {
    r2MaxGap: parseRatio(env.MARKET_R2_MAX_GAP, DEFAULT_R2_MAX_GAP),
    fluctuationThreshold: parseRatio(env.MARKET_FLUCTUATION_THRESHOLD, DEFAULT_FLUCTUATION_THRESHOLD),
  }
}

/** 取观测所属的自然日（JST，无夏令时，直接用固定偏移）。 */
export function marketDateKey(value: string | Date | null | undefined): string {
  if (value === null || value === undefined || value === '') return ''
  const date = value instanceof Date ? value : new Date(value)
  if (Number.isNaN(date.getTime())) return ''
  return new Date(date.getTime() + JST_OFFSET_MS).toISOString().slice(0, 10)
}

export function isValidPrice(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value) && value > 0
}

function roundPrice(value: number): number {
  return Math.round(value)
}

function roundRate(value: number): number {
  return Math.round(value * 10000) / 10000
}

export interface PriceRuleInput {
  marketPrices: readonly number[]
  localPrices: readonly number[]
  r2MaxGap?: number
}

export interface PriceRuleOutcome {
  marketPrice: number | null
  localPrice: number | null
  marketCount: number
  localCount: number
  referencePrice: number | null
  suggestedBuyMark: BuyMark | null
  ruleHit: PriceRuleHit | null
  /** R1 兜底（当地价低于市场价超过 5%）时置 true，审核时必须显式确认。 */
  requiresConfirmation: boolean
}

/**
 * 计算一条「卡牌 + 日期 + 价格类型」的参考价与建议买取标记。
 * 输入里的非法价格（非正数 / NaN）会被忽略。
 */
export function computePriceRule(input: PriceRuleInput): PriceRuleOutcome {
  const market = input.marketPrices.filter(isValidPrice)
  const local = input.localPrices.filter(isValidPrice)
  const marketCount = market.length
  const localCount = local.length

  const rawMarketAverage =
    marketCount > 0 ? market.reduce((sum, price) => sum + price, 0) / marketCount : null
  const marketPrice = rawMarketAverage !== null ? roundPrice(rawMarketAverage) : null
  const localPrice = localCount > 0 ? Math.max(...local) : null
  const r2MaxGap = input.r2MaxGap ?? DEFAULT_R2_MAX_GAP

  if (rawMarketAverage === null && localPrice === null) {
    return {
      marketPrice: null,
      localPrice: null,
      marketCount,
      localCount,
      referencePrice: null,
      suggestedBuyMark: null,
      ruleHit: null,
      requiresConfirmation: false,
    }
  }

  if (rawMarketAverage !== null && localPrice !== null) {
    if (localPrice > rawMarketAverage) {
      // R3 + R4：当地价高于市场价 → 跟名古屋持平，高价买取。
      return {
        marketPrice,
        localPrice,
        marketCount,
        localCount,
        referencePrice: localPrice,
        suggestedBuyMark: 'high_value',
        ruleHit: 'R3_R4',
        requiresConfirmation: false,
      }
    }
    const gap = (rawMarketAverage - localPrice) / rawMarketAverage
    if (gap <= r2MaxGap + Number.EPSILON) {
      // R2：当地价 ≤ 市场价且差额 ≤ 5% → 按名古屋定价，不减额买取。
      return {
        marketPrice,
        localPrice,
        marketCount,
        localCount,
        referencePrice: localPrice,
        suggestedBuyMark: 'no_deduction',
        ruleHit: 'R2',
        requiresConfirmation: false,
      }
    }
    // 规则未覆盖：当地价低于市场价超过 5%。暂按 R1 兜底取市场价、高价买取，并标记需确认。
    return {
      marketPrice,
      localPrice,
      marketCount,
      localCount,
      referencePrice: marketPrice,
      suggestedBuyMark: 'high_value',
      ruleHit: 'R1',
      requiresConfirmation: true,
    }
  }

  if (rawMarketAverage !== null) {
    // R5：只有市场价 → 取市场均价，高价买取。
    return {
      marketPrice,
      localPrice: null,
      marketCount,
      localCount,
      referencePrice: marketPrice,
      suggestedBuyMark: 'high_value',
      ruleHit: 'R5',
      requiresConfirmation: false,
    }
  }

  // R6：只有当地价 → 取当地最高价，沿用高价买取标记。
  return {
    marketPrice: null,
    localPrice,
    marketCount,
    localCount,
    referencePrice: localPrice,
    suggestedBuyMark: 'high_value',
    ruleHit: 'R6',
    requiresConfirmation: false,
  }
}

export interface FluctuationOutcome {
  rate: number | null
  level: FluctuationLevel
}

/**
 * 与上一有效日期的参考价比较；没有上一日期数据时视为正常波动。
 */
export function evaluateFluctuation(
  currentReference: number | null,
  previousReference: number | null,
  threshold: number = DEFAULT_FLUCTUATION_THRESHOLD,
): FluctuationOutcome {
  if (
    currentReference === null ||
    previousReference === null ||
    !isValidPrice(currentReference) ||
    !isValidPrice(previousReference)
  ) {
    return { rate: null, level: 'normal' }
  }
  const rate = roundRate(Math.abs(currentReference - previousReference) / previousReference)
  return {
    rate,
    level: rate > threshold + Number.EPSILON ? 'large' : 'normal',
  }
}
