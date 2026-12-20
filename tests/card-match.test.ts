import assert from 'node:assert/strict'
import test from 'node:test'

import {
  matchCardAgainstLibrary,
  matchCardAttributesAgainstLibrary,
  parseCardMatchRequest,
  type CardLibraryEntry,
} from '../src/lib/card-match'
import type { CardImageFingerprint } from '../src/lib/card-image-fingerprint'

const fingerprint: CardImageFingerprint = {
  version: 'cfp-v1',
  artPHash: '0123456789abcdef',
  artDHash: '0123456789abcdef',
  fullPHash: '0123456789abcdef',
  palette: Array.from({ length: 48 }, (_, index) => index),
}

const library: CardLibraryEntry[] = [
  {
    id: 1,
    name: 'ピカチュウEX',
    code: 'CP6 094/087',
    price: 800000,
    imageUrl: null,
    ipName: 'ポケモン',
    seriesName: 'XY',
    rarityName: 'SR',
    fingerprints: [fingerprint],
  },
  {
    id: 2,
    name: 'リザードンEX',
    code: 'CP6 095/087',
    price: 1200000,
    imageUrl: null,
    ipName: 'ポケモン',
    seriesName: 'XY',
    rarityName: 'SR',
    fingerprints: [],
  },
]

test('parseCardMatchRequest accepts items without fingerprint for attribute-only matching', () => {
  const parsed = parseCardMatchRequest({
    items: [
      { attributes: { cardName: 'ピカチュウEX', collectorNo: '094/087' } },
      { fingerprint: null, attributes: { cardName: 'リザードンEX' } },
    ],
  })
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  assert.equal(parsed.items.length, 2)
  assert.equal(parsed.items[0]!.fingerprint, null)
  assert.equal(parsed.items[1]!.fingerprint, null)
})

test('parseCardMatchRequest still rejects malformed or unsupported fingerprints', () => {
  const malformed = parseCardMatchRequest({
    items: [{ fingerprint: { version: 'cfp-v1' }, attributes: {} }],
  })
  assert.equal(malformed.ok, false)
  if (!malformed.ok) assert.match(malformed.error, /fingerprint 格式无效/)

  const unsupported = parseCardMatchRequest({
    items: [{ fingerprint: { ...fingerprint, version: 'cfp-v0' }, attributes: {} }],
  })
  assert.equal(unsupported.ok, false)
  if (!unsupported.ok) assert.match(unsupported.error, /version 不受支持/)
})

test('attribute-only matching auto-matches exact code and name and falls back to review when ambiguous', () => {
  const exact = matchCardAttributesAgainstLibrary(
    { cardName: 'ピカチュウEX', collectorNo: '094/087', setCode: 'CP6' },
    library,
  )
  assert.equal(exact.decision, 'auto_match')
  assert.equal(exact.top?.card.id, 1)
  assert.equal(exact.top?.visualScore, 0)

  const codeOnly = matchCardAttributesAgainstLibrary(
    { collectorNo: '094/087', setCode: 'CP6' },
    library,
  )
  assert.equal(codeOnly.decision, 'needs_review')
  assert.equal(codeOnly.top?.card.id, 1)

  const ambiguous = matchCardAttributesAgainstLibrary(
    { cardName: 'ピカチュウEX', collectorNo: '094/087', setCode: 'CP6' },
    [...library, { ...library[0]!, id: 3 }],
  )
  assert.equal(ambiguous.decision, 'needs_review')

  const none = matchCardAttributesAgainstLibrary({ collectorNo: '999/999' }, library)
  assert.equal(none.decision, 'no_match')
  assert.equal(none.top, null)
})

test('visual matching continues to work alongside the nullable request type', () => {
  const result = matchCardAgainstLibrary(
    { fingerprint, attributes: { cardName: 'ピカチュウEX', collectorNo: '094/087', setCode: 'CP6' } },
    library,
  )
  assert.equal(result.decision, 'auto_match')
  assert.equal(result.top?.card.id, 1)
})
