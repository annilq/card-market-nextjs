import assert from 'node:assert/strict'
import test from 'node:test'

import {
  matchCardAgainstLibrary,
  matchCardAttributesAgainstLibrary,
  parseCardMatchRequest,
  resolveCardMatchImageUrl,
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

const alternateFingerprint: CardImageFingerprint = {
  version: 'cfp-v1',
  artPHash: 'f0f0f0f0f0f0f0f0',
  artDHash: 'f0f0f0f0f0f0f0f0',
  fullPHash: 'f0f0f0f0f0f0f0f0',
  palette: Array.from({ length: 48 }, (_, index) => 255 - index),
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

test('attribute-only matching is disabled and always returns no_match', () => {
  const exact = matchCardAttributesAgainstLibrary(
    { cardName: 'ピカチュウEX', collectorNo: '094/087', setCode: 'CP6' },
    library,
  )
  assert.equal(exact.decision, 'no_match')
  assert.equal(exact.top, null)
  assert.deepEqual(exact.candidates, [])

  const codeOnly = matchCardAttributesAgainstLibrary(
    { collectorNo: '094/087', setCode: 'CP6' },
    library,
  )
  assert.equal(codeOnly.decision, 'no_match')
  assert.equal(codeOnly.top, null)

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

test('visual similarity and number similarity are evaluated together without hard-rejecting code mismatches', () => {
  const sameNumberLibrary: CardLibraryEntry[] = [
    {
      ...library[0]!,
      id: 11,
      name: 'ピカチュウEX',
      code: 'CP6 094/087',
      seriesName: 'XY',
      fingerprints: [fingerprint],
    },
    {
      ...library[0]!,
      id: 12,
      name: 'ピカチュウEX',
      code: 'SV2 094/087',
      seriesName: 'SV',
      fingerprints: [alternateFingerprint],
    },
  ]

  const wrongSeriesCode = matchCardAgainstLibrary(
    {
      fingerprint,
      attributes: { cardName: 'ピカチュウEX', collectorNo: '094/087', setCode: 'SV2' },
    },
    sameNumberLibrary,
  )
  assert.equal(wrongSeriesCode.top?.card.id, 11)
  assert.equal(wrongSeriesCode.decision, 'auto_match')
  assert.equal(wrongSeriesCode.top?.factors.codeMatch, false)
  assert.equal(wrongSeriesCode.top?.factors.codeSimilarity, 0.25)

  const rightSeriesByVisual = matchCardAgainstLibrary(
    {
      fingerprint: alternateFingerprint,
      attributes: { cardName: 'ピカチュウEX', collectorNo: '094/087', setCode: 'CP6' },
    },
    sameNumberLibrary,
  )
  assert.equal(rightSeriesByVisual.top?.card.id, 12)
  assert.equal(rightSeriesByVisual.decision, 'auto_match')
  assert.equal(rightSeriesByVisual.top?.factors.codeSimilarity, 0.25)
})

test('attributes no longer break ties when visual similarity is equal', () => {
  const sameArtLibrary: CardLibraryEntry[] = [
    { ...library[0]!, id: 21, code: 'CP6 094/087', seriesName: 'XY', fingerprints: [fingerprint] },
    { ...library[0]!, id: 22, code: 'SV2 094/087', seriesName: 'SV', fingerprints: [fingerprint] },
  ]

  const result = matchCardAgainstLibrary(
    {
      fingerprint,
      attributes: { cardName: 'ピカチュウEX', collectorNo: '094/087', setCode: 'SV2', series: 'SV' },
    },
    sameArtLibrary,
  )
  assert.equal(result.top?.card.id, 21)
  assert.equal(result.margin, 0)
  assert.equal(result.decision, 'needs_review')
  assert.equal(result.top?.factors.codeSimilarity, 0.25)
})

test('attribute-only matching ignores shared collector numbers and returns no_match', () => {
  const sameNumberLibrary: CardLibraryEntry[] = [
    { ...library[0]!, id: 31, code: 'CP6 094/087', seriesName: 'XY', fingerprints: [] },
    { ...library[0]!, id: 32, code: 'SV2 094/087', seriesName: 'SV', fingerprints: [] },
  ]

  const numberOnly = matchCardAttributesAgainstLibrary(
    { cardName: 'ピカチュウEX', collectorNo: '094/087' },
    sameNumberLibrary,
  )
  assert.equal(numberOnly.decision, 'no_match')
  assert.equal(numberOnly.top, null)
  assert.equal(numberOnly.candidates.length, 0)
})

test('a far price gap blocks auto-match and requires confirmation even when the card image matches', () => {
  const far = matchCardAgainstLibrary(
    {
      fingerprint,
      attributes: {
        cardName: 'ピカチュウEX',
        collectorNo: '094/087',
        setCode: 'CP6',
        price: 1,
      },
    },
    library,
  )
  assert.equal(far.top?.card.id, 1)
  assert.equal(far.top?.priceCheck?.status, 'far')
  assert.match(far.top?.priceCheck?.note ?? '', /需要人工确认/)
  assert.equal(far.decision, 'needs_review')

  const close = matchCardAgainstLibrary(
    {
      fingerprint,
      attributes: {
        cardName: 'ピカチュウEX',
        collectorNo: '094/087',
        setCode: 'CP6',
        price: 750000,
      },
    },
    library,
  )
  assert.equal(close.top?.card.id, 1)
  assert.equal(close.top?.priceCheck?.status, 'close')
  assert.equal(close.decision, 'auto_match')
})

test('attribute-only matching ignores price when there is no image fingerprint', () => {
  const far = matchCardAttributesAgainstLibrary(
    {
      cardName: 'ピカチュウEX',
      collectorNo: '094/087',
      setCode: 'CP6',
      price: 1,
    },
    library,
  )
  assert.equal(far.decision, 'no_match')
  assert.equal(far.top, null)
})

test('price similarity participates in ranking when visual and attribute signals tie', () => {
  const pricedLibrary: CardLibraryEntry[] = [
    { ...library[0]!, id: 41, price: 800000, fingerprints: [fingerprint] },
    { ...library[0]!, id: 42, price: 200000, fingerprints: [fingerprint] },
  ]
  const result = matchCardAgainstLibrary(
    {
      fingerprint,
      attributes: {
        cardName: 'ピカチュウEX',
        collectorNo: '094/087',
        setCode: 'CP6',
        price: 790000,
      },
    },
    pricedLibrary,
  )
  assert.equal(result.top?.card.id, 41)
  assert.ok((result.candidates[0]?.score ?? 0) > (result.candidates[1]?.score ?? 0))
  assert.ok(
    (result.candidates[0]?.factors.priceSimilarity ?? 0) >
      (result.candidates[1]?.factors.priceSimilarity ?? 0),
  )
})

test('card match image URLs prefer the configured public site origin over the internal request host', () => {
  assert.equal(
    resolveCardMatchImageUrl(
      '/api/media/file/3721.webp',
      'http://0.0.0.0:3100/api/card-match',
      'https://www.koduckya.jp',
    ),
    'https://www.koduckya.jp/api/media/file/3721.webp',
  )
  assert.equal(
    resolveCardMatchImageUrl(
      '/api/media/file/3721.webp',
      'http://localhost:3100/api/card-match',
      null,
    ),
    'http://localhost:3100/api/media/file/3721.webp',
  )
  assert.equal(
    resolveCardMatchImageUrl(
      'https://media.example.test/3721.webp',
      'http://0.0.0.0:3100/api/card-match',
      'https://www.koduckya.jp',
    ),
    'https://media.example.test/3721.webp',
  )
})
