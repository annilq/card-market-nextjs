import assert from 'node:assert/strict'
import test from 'node:test'

import {
  computePriceRule,
  evaluateFluctuation,
  marketDateKey,
  readPriceRuleConfig,
} from '../src/lib/price-reference'

test('R5: 只有市场价时取大店均价并建议高价买取', () => {
  const result = computePriceRule({ marketPrices: [1000, 2000], localPrices: [] })
  assert.equal(result.marketPrice, 1500)
  assert.equal(result.localPrice, null)
  assert.equal(result.marketCount, 2)
  assert.equal(result.localCount, 0)
  assert.equal(result.referencePrice, 1500)
  assert.equal(result.suggestedBuyMark, 'high_value')
  assert.equal(result.ruleHit, 'R5')
  assert.equal(result.requiresConfirmation, false)
})

test('R6: 只有当地价时取当地最高价并建议高价买取', () => {
  const result = computePriceRule({ marketPrices: [], localPrices: [1200, 1800, 1500] })
  assert.equal(result.marketPrice, null)
  assert.equal(result.localPrice, 1800)
  assert.equal(result.referencePrice, 1800)
  assert.equal(result.suggestedBuyMark, 'high_value')
  assert.equal(result.ruleHit, 'R6')
})

test('R2: 当地价不高于市场价且差额在 5% 内', () => {
  const result = computePriceRule({ marketPrices: [1000], localPrices: [950] })
  assert.equal(result.referencePrice, 950)
  assert.equal(result.suggestedBuyMark, 'no_deduction')
  assert.equal(result.ruleHit, 'R2')
  assert.equal(result.requiresConfirmation, false)
})

test('R2: 当地价等于市场价', () => {
  const result = computePriceRule({ marketPrices: [1000], localPrices: [1000] })
  assert.equal(result.ruleHit, 'R2')
  assert.equal(result.referencePrice, 1000)
  assert.equal(result.suggestedBuyMark, 'no_deduction')
})

test('R3+R4: 当地价高于市场价时跟当地价并建议高价买取', () => {
  const close = computePriceRule({ marketPrices: [1000], localPrices: [1020] })
  assert.equal(close.ruleHit, 'R3_R4')
  assert.equal(close.referencePrice, 1020)
  assert.equal(close.suggestedBuyMark, 'high_value')

  const high = computePriceRule({ marketPrices: [1000], localPrices: [1500] })
  assert.equal(high.ruleHit, 'R3_R4')
  assert.equal(high.referencePrice, 1500)
  assert.equal(high.suggestedBuyMark, 'high_value')
})

test('R1 兜底: 当地价低于市场价超过 5% 时取市场价并标记需确认', () => {
  const result = computePriceRule({ marketPrices: [1000], localPrices: [900] })
  assert.equal(result.ruleHit, 'R1')
  assert.equal(result.referencePrice, 1000)
  assert.equal(result.suggestedBuyMark, 'high_value')
  assert.equal(result.requiresConfirmation, true)
})

test('R1 兜底阈值可配置', () => {
  const result = computePriceRule({ marketPrices: [1000], localPrices: [900], r2MaxGap: 0.15 })
  assert.equal(result.ruleHit, 'R2')
  assert.equal(result.referencePrice, 900)
  assert.equal(result.suggestedBuyMark, 'no_deduction')
})

test('无市场价也无当地价时不出参考价', () => {
  const result = computePriceRule({ marketPrices: [], localPrices: [] })
  assert.equal(result.referencePrice, null)
  assert.equal(result.suggestedBuyMark, null)
  assert.equal(result.ruleHit, null)
  assert.equal(result.requiresConfirmation, false)
})

test('非法价格被忽略，市场均价四舍五入', () => {
  const result = computePriceRule({
    marketPrices: [1000, 1001, 0, -1, Number.NaN],
    localPrices: [Number.POSITIVE_INFINITY],
  })
  assert.equal(result.marketCount, 2)
  assert.equal(result.localCount, 0)
  assert.equal(result.marketPrice, 1001)
  assert.equal(result.referencePrice, 1001)
  assert.equal(result.ruleHit, 'R5')
})

test('波动判断：没有上一日期视为正常', () => {
  assert.deepEqual(evaluateFluctuation(1200, null), { rate: null, level: 'normal' })
})

test('波动判断：阈值内正常，超过阈值大幅波动', () => {
  assert.deepEqual(evaluateFluctuation(1200, 1000), { rate: 0.2, level: 'normal' })
  assert.deepEqual(evaluateFluctuation(1201, 1000), { rate: 0.201, level: 'large' })
  assert.deepEqual(evaluateFluctuation(800, 1000), { rate: 0.2, level: 'normal' })
  assert.deepEqual(evaluateFluctuation(700, 1000, 0.25), { rate: 0.3, level: 'large' })
})

test('波动判断：上一参考价非法时视为正常', () => {
  assert.deepEqual(evaluateFluctuation(1200, 0), { rate: null, level: 'normal' })
})

test('规则参数从环境变量读取，非法值回退默认', () => {
  assert.deepEqual(readPriceRuleConfig({}), { r2MaxGap: 0.05, fluctuationThreshold: 0.2 })
  assert.deepEqual(readPriceRuleConfig({ MARKET_R2_MAX_GAP: '0.1', MARKET_FLUCTUATION_THRESHOLD: '0.3' }), {
    r2MaxGap: 0.1,
    fluctuationThreshold: 0.3,
  })
  assert.deepEqual(readPriceRuleConfig({ MARKET_R2_MAX_GAP: '2', MARKET_FLUCTUATION_THRESHOLD: 'abc' }), {
    r2MaxGap: 0.05,
    fluctuationThreshold: 0.2,
  })
})

test('marketDateKey 按日本时间划分自然日', () => {
  assert.equal(marketDateKey('2026-12-20T14:59:59.000Z'), '2026-12-20')
  assert.equal(marketDateKey('2026-12-20T15:00:00.000Z'), '2026-12-21')
  assert.equal(marketDateKey(''), '')
})
