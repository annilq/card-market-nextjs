import assert from 'node:assert/strict'
import test from 'node:test'

import {
  addConfirmedCardFingerprint,
  parseConfirmedCardFingerprints,
} from '../src/lib/card-confirmed-fingerprints'
import {
  loadConfirmedAttributeBindings,
  saveConfirmedAttributeBindings,
  type CardAttributeStorePool,
} from '../src/lib/card-attribute-fingerprint-store'
import {
  attributeMarkersFromFields,
  buildConfirmedAttributeBindings,
  createCardAttributeFingerprint,
  createCardAttributeMarker,
} from '../src/lib/card-attribute-fingerprint'
import { type CardImageFingerprint } from '../src/lib/card-image-fingerprint'
import {
  matchCardAgainstLibrary,
  parseCardMatchConfirmRequest,
  parseCardMatchRequest,
  type CardLibraryEntry,
} from '../src/lib/card-match'

const fingerprint: CardImageFingerprint = {
  version: 'cfp-v1',
  artPHash: '0123456789abcdef',
  artDHash: '0123456789abcdef',
  fullPHash: '0123456789abcdef',
  palette: Array.from({ length: 48 }, (_, index) => index),
}

const mediaFingerprint: CardImageFingerprint = {
  version: 'cfp-v1',
  artPHash: 'f0f0f0f0f0f0f0f0',
  artDHash: 'f0f0f0f0f0f0f0f0',
  fullPHash: 'f0f0f0f0f0f0f0f0',
  palette: Array.from({ length: 48 }, (_, index) => 255 - index),
}

test('marker fingerprints normalize PSA, unopened and series labels', () => {
  const psa10 = createCardAttributeMarker('condition', 'PSA10')
  const psaSpaced = createCardAttributeMarker('condition', 'PSA 10')
  const psaBadge = createCardAttributeMarker('condition', 'PSA鑑定品')
  assert.ok(psa10)
  assert.equal(psa10.dimension, 'cardStatus')
  assert.equal(psa10.canonical, 'psa')
  assert.equal(psaSpaced?.key, psa10.key)
  assert.equal(psaBadge?.key, psa10.key)

  const unopened = createCardAttributeMarker('condition', '未開封')
  assert.ok(unopened)
  assert.equal(unopened.dimension, 'cardStatus')
  assert.equal(unopened.canonical, 'unopened')
  assert.notEqual(unopened.key, psa10.key)

  const series = createCardAttributeMarker('series', 'XY')
  assert.ok(series)
  assert.equal(series.dimension, 'series')
  assert.equal(series.canonical, 'xy')

  const rarity = createCardAttributeMarker('rarity', 'Promo (P)')
  assert.ok(rarity)
  assert.equal(rarity.dimension, 'rarity')
  assert.equal(rarity.canonical, 'promop')

  assert.equal(createCardAttributeMarker('condition', '1ED'), null)
})

test('attribute markers are resolved by value from bottom label markers', () => {
  const markers = attributeMarkersFromFields({
    labelMarkers: ['PSA10', 'XY', 'Promo (P)', 'SV', '¥2,730,000', '1ED'],
  })
  assert.deepEqual(
    markers.map((marker) => [marker.dimension, marker.canonical]),
    [
      ['cardStatus', 'psa'],
      ['series', 'xy'],
      ['rarity', 'promop'],
    ],
  )

  const deduped = attributeMarkersFromFields({ labelMarkers: ['PSA10', 'PSA鑑定品'] })
  assert.equal(deduped.length, 1)
  assert.deepEqual(attributeMarkersFromFields({ labelMarkers: [] }), [])
})

function createMemoryBindingPool(): CardAttributeStorePool & {
  rows: Array<Record<string, unknown>>
  queries: number
} {
  const rows: Array<Record<string, unknown>> = []
  const state = {
    rows,
    queries: 0,
    async query(text: string, values: unknown[] = []) {
      state.queries += 1
      if (text.includes('INSERT INTO card_attribute_fingerprints')) {
        const [marker_key, marker_text, source, attribute_key, attribute_value, attribute_fingerprint_key] = values
        const existing = rows.find(
          (row) =>
            row.marker_key === marker_key &&
            row.attribute_key === attribute_key &&
            row.attribute_value === attribute_value,
        )
        if (existing) {
          existing.marker_text = marker_text
          existing.source = source
          existing.attribute_fingerprint_key = attribute_fingerprint_key
        } else {
          rows.push({
            id: rows.length + 1,
            marker_key,
            marker_text,
            source,
            attribute_key,
            attribute_value,
            attribute_fingerprint_key,
          })
        }
      }
      if (text.includes('SELECT marker_key')) {
        return { rows: rows.map((row) => ({ ...row })) }
      }
      return { rows: [] }
    },
  }
  return state
}

test('confirmed attribute bindings are stored globally and deduplicated', async () => {
  const psa = createCardAttributeMarker('condition', 'PSA10')!
  const series = createCardAttributeMarker('series', 'XY')!
  const bindings = buildConfirmedAttributeBindings([psa, series], {
    cardStatus: 'PSA鑑定品',
    series: 'XY',
  })
  assert.equal(bindings.length, 2)
  assert.equal(
    bindings[0]!.attribute.key,
    createCardAttributeFingerprint('cardStatus', 'PSA鑑定品')?.key,
  )
  assert.equal(bindings[1]!.attribute.value, 'XY')

  const pool = createMemoryBindingPool()
  assert.equal(await saveConfirmedAttributeBindings(pool, bindings), 2)
  assert.equal(pool.rows.length, 2)
  const loaded = await loadConfirmedAttributeBindings(pool)
  assert.equal(loaded.length, 2)
  assert.deepEqual(
    loaded.map((binding) => [binding.markerKey, binding.dimension, binding.attribute.value]),
    [
      [psa.key, 'cardStatus', 'PSA鑑定品'],
      [series.key, 'series', 'XY'],
    ],
  )

  const queriesBefore = pool.queries
  assert.equal(await saveConfirmedAttributeBindings(pool, bindings), 2)
  assert.equal(pool.queries, queriesBefore + 2)
  assert.equal(pool.rows.length, 2)

  const unopened = createCardAttributeMarker('condition', '未開封')!
  const extra = buildConfirmedAttributeBindings([unopened], { cardStatus: 'プロモ未開封' })
  await saveConfirmedAttributeBindings(pool, extra)
  assert.equal(pool.rows.length, 3)
  const merged = await loadConfirmedAttributeBindings(pool)
  assert.equal(merged.length, 3)
  assert.ok(merged.some((binding) => binding.markerKey === unopened.key))

  const mediaEntry = { ...mediaFingerprint, mediaId: 11 }
  const stored = addConfirmedCardFingerprint([mediaEntry], fingerprint)
  assert.equal(stored.added, true)
  assert.equal(parseConfirmedCardFingerprints(stored.fingerprints).length, 1)
  assert.equal('attributeBindings' in (stored.fingerprints[1] as object), false)
  assert.equal(addConfirmedCardFingerprint(stored.fingerprints, fingerprint).added, false)
})

test('confirmed marker mappings filter library candidates globally by attribute key and value', () => {
  const psa = createCardAttributeMarker('condition', 'PSA 10')!
  const bindings = buildConfirmedAttributeBindings([psa], { cardStatus: 'PSA鑑定品' })
  const library: CardLibraryEntry[] = [
    {
      id: 1,
      name: 'ピカチュウ 裸卡',
      code: 'SV4a 217/190',
      price: null,
      imageUrl: null,
      ipName: 'ポケモン',
      seriesName: 'SV',
      rarityName: 'SAR',
      cardStatusName: 'シングルカード',
      fingerprints: [fingerprint],
    },
    {
      id: 2,
      name: 'ピカチュウ PSA鑑定品',
      code: 'SV4a 217/190',
      price: null,
      imageUrl: null,
      ipName: 'ポケモン',
      seriesName: 'SV',
      rarityName: 'SAR',
      cardStatusName: 'PSA鑑定品',
      fingerprints: [fingerprint],
    },
  ]

  const result = matchCardAgainstLibrary(
    {
      fingerprint,
      attributes: {},
      attributeMarkers: [psa],
    },
    library,
    undefined,
    bindings,
  )
  assert.equal(result.top?.card.id, 2)
  assert.equal(result.top?.card.cardStatusName, 'PSA鑑定品')
  assert.equal(result.decision, 'auto_match')
  assert.ok(!result.candidates.some((candidate) => candidate.card.id === 1))
})

test('confirmed unopened marker does not exclude sibling unopened card statuses', () => {
  const unopened = createCardAttributeMarker('condition', '未開封')!
  const bindings = buildConfirmedAttributeBindings([unopened], { cardStatus: 'プロモ未開封' })
  const library: CardLibraryEntry[] = [
    {
      id: 1,
      name: '未開封ボックス',
      code: null,
      price: null,
      imageUrl: null,
      ipName: 'ポケモンBOX',
      seriesName: 'BOX',
      rarityName: 'BOX',
      cardStatusName: '未開封ボックス',
      fingerprints: [fingerprint],
    },
    {
      id: 2,
      name: '裸卡',
      code: null,
      price: null,
      imageUrl: null,
      ipName: 'ポケモン',
      seriesName: 'BOX',
      rarityName: 'SR',
      cardStatusName: 'シングルカード',
      fingerprints: [fingerprint],
    },
    {
      id: 3,
      name: 'プロモ未開封',
      code: null,
      price: null,
      imageUrl: null,
      ipName: 'ポケモン',
      seriesName: 'BOX',
      rarityName: 'PROMO',
      cardStatusName: 'プロモ未開封',
      fingerprints: [fingerprint],
    },
  ]

  const result = matchCardAgainstLibrary(
    { fingerprint, attributes: {}, attributeMarkers: [unopened] },
    library,
    undefined,
    bindings,
  )
  assert.deepEqual(
    result.candidates.map((candidate) => candidate.card.id).sort((a, b) => a - b),
    [1, 3],
  )
  assert.equal(result.top?.card.id, 1)
})

test('rarity markers reference koduckya rarity labels', () => {
  const promo = createCardAttributeMarker('rarity', 'Promo (P)')!
  const library: CardLibraryEntry[] = [
    {
      id: 1,
      name: 'プロモカード',
      code: null,
      price: null,
      imageUrl: null,
      ipName: 'ポケモンカード',
      seriesName: 'SV',
      rarityName: 'プロモ',
      cardStatusName: 'シングルカード',
      fingerprints: [fingerprint],
    },
    {
      id: 2,
      name: 'SRカード',
      code: null,
      price: null,
      imageUrl: null,
      ipName: 'ポケモンカード',
      seriesName: 'SV',
      rarityName: 'SR',
      cardStatusName: 'シングルカード',
      fingerprints: [fingerprint],
    },
  ]
  const result = matchCardAgainstLibrary(
    { fingerprint, attributes: {}, attributeMarkers: [promo] },
    library,
  )
  assert.equal(result.top?.card.id, 1)
  assert.equal(result.top?.factors.markerMatch, true)
})

test('unconfirmed markers still prefer the library card whose attributes match', () => {
  const psa = createCardAttributeMarker('condition', 'PSA10')!
  const library: CardLibraryEntry[] = [
    {
      id: 1,
      name: 'ピカチュウ 裸卡',
      code: 'SV4a 217/190',
      price: null,
      imageUrl: null,
      ipName: 'ポケモン',
      seriesName: 'SV',
      rarityName: 'SAR',
      cardStatusName: 'シングルカード',
      fingerprints: [fingerprint],
    },
    {
      id: 2,
      name: 'ピカチュウ PSA鑑定品',
      code: 'SV4a 217/190',
      price: null,
      imageUrl: null,
      ipName: 'ポケモン',
      seriesName: 'SV',
      rarityName: 'SAR',
      cardStatusName: 'PSA鑑定品',
      fingerprints: [fingerprint],
    },
  ]

  const result = matchCardAgainstLibrary(
    {
      fingerprint,
      attributes: {},
      attributeMarkers: [psa],
    },
    library,
  )
  assert.equal(result.top?.card.id, 2)
  assert.equal(result.top?.factors.cardStatusMatch, true)
  assert.equal(result.candidates.find((candidate) => candidate.card.id === 1)?.factors.cardStatusMatch, false)
  assert.equal(result.decision, 'auto_match')

  const series = createCardAttributeMarker('series', 'XY')!
  const bySeries = matchCardAgainstLibrary(
    {
      fingerprint,
      attributes: {},
      attributeMarkers: [series],
    },
    [
      { ...library[0]!, id: 3, seriesName: 'XY', cardStatusName: 'PSA鑑定品' },
      { ...library[0]!, id: 4, seriesName: 'SV', cardStatusName: 'PSA鑑定品' },
    ],
  )
  assert.equal(bySeries.top?.card.id, 3)
  assert.equal(bySeries.top?.factors.markerMatch, true)
})

test('match and confirm requests validate attribute markers', () => {
  const psa = createCardAttributeMarker('condition', 'PSA10')!
  const matchRequest = parseCardMatchRequest({
    items: [
      {
        fingerprint,
        attributes: {},
        attributeMarkers: [{ ...psa, extra: 'ignored' }],
      },
    ],
  })
  assert.equal(matchRequest.ok, true)
  if (matchRequest.ok) {
    assert.deepEqual(matchRequest.items[0]!.attributeMarkers, [psa])
  }

  const invalidMatch = parseCardMatchRequest({
    items: [{ fingerprint, attributes: {}, attributeMarkers: [{ version: 'mfp-v1', text: '1ED' }] }],
  })
  assert.equal(invalidMatch.ok, false)
  if (!invalidMatch.ok) assert.match(invalidMatch.error, /attributeMarkers/)

  const confirmRequest = parseCardMatchConfirmRequest({
    cardId: 2579,
    fingerprint,
    attributeMarkers: [psa],
  })
  assert.equal(confirmRequest.ok, true)
  if (confirmRequest.ok) {
    assert.deepEqual(confirmRequest.request.attributeMarkers, [psa])
  }

  const invalidConfirm = parseCardMatchConfirmRequest({
    cardId: 2579,
    fingerprint,
    attributeMarkers: [{ version: 'mfp-v1', source: 'condition', dimension: 'cardStatus', text: '1ED' }],
  })
  assert.equal(invalidConfirm.ok, false)
})
