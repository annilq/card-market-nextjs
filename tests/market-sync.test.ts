import assert from 'node:assert/strict'
import test from 'node:test'

import { MARKET_SYNC_KINDS, parseMarketSyncRequest } from '../src/lib/market-sync'

test('market sync accepts image-upload sources from the collector', () => {
  assert.ok(MARKET_SYNC_KINDS.includes('image-upload'))

  const parsed = parseMarketSyncRequest({
    source: {
      sourceKey: 'collector:target:7',
      name: '手动上传图片（市场）',
      sourceType: 'market',
      kind: 'image-upload',
      target: 'manual-upload:market',
    },
    items: [
      {
        idempotencyKey: 'upload:upload:abc:0:0',
        sourceUrl: 'https://x.com/shop/status/1',
        attributes: {
          cardName: 'ピカチュウEX',
          collectorNo: '094/087',
          price: 800000,
          currency: 'JPY',
        },
        evidence: {},
        confidence: {},
        attributeStatus: {},
        fingerprint: null,
      },
    ],
  })

  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  assert.equal(parsed.source.kind, 'image-upload')
  assert.equal(parsed.source.sourceType, 'market')
  assert.equal(parsed.items.length, 1)
  assert.equal(parsed.items[0]!.attributes.priceType, 'buyback')
})

test('market sync still rejects unsupported source kinds', () => {
  const parsed = parseMarketSyncRequest({
    source: {
      sourceKey: 'collector:target:8',
      name: 'Unknown',
      sourceType: 'market',
      kind: 'unknown-kind',
    },
    items: [
      {
        idempotencyKey: 'k1',
        sourceUrl: 'https://example.com/1',
        attributes: {},
      },
    ],
  })

  assert.equal(parsed.ok, false)
  if (!parsed.ok) assert.match(parsed.error, /source\.kind 不受支持/)
})
