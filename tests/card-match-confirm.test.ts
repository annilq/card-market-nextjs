import assert from 'node:assert/strict'
import test from 'node:test'

import {
  addConfirmedCardFingerprint,
  isConfirmedCardFingerprint,
  parseConfirmedCardFingerprints,
  removeConfirmedCardFingerprint,
} from '../src/lib/card-confirmed-fingerprints'
import { isCardImageFingerprint, type CardImageFingerprint } from '../src/lib/card-image-fingerprint'
import {
  matchCardAgainstLibrary,
  parseCardMatchConfirmRequest,
  type CardLibraryEntry,
} from '../src/lib/card-match'

const confirmedCandidateFingerprint: CardImageFingerprint = {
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

test('parseCardMatchConfirmRequest validates card id and fingerprint', () => {
  const parsed = parseCardMatchConfirmRequest({
    cardId: '2579',
    fingerprint: { ...confirmedCandidateFingerprint, extra: 'ignored' },
  })
  assert.equal(parsed.ok, true)
  if (!parsed.ok) return
  assert.equal(parsed.request.cardId, 2579)
  assert.deepEqual(parsed.request.fingerprint, confirmedCandidateFingerprint)

  assert.equal(parseCardMatchConfirmRequest({ cardId: 0, fingerprint: confirmedCandidateFingerprint }).ok, false)
  assert.equal(parseCardMatchConfirmRequest({ cardId: 'abc', fingerprint: confirmedCandidateFingerprint }).ok, false)
  assert.equal(parseCardMatchConfirmRequest({ cardId: 1, fingerprint: { version: 'cfp-v1' } }).ok, false)
  assert.equal(
    parseCardMatchConfirmRequest({
      cardId: 1,
      fingerprint: { ...confirmedCandidateFingerprint, version: 'cfp-v0' },
    }).ok,
    false,
  )
})

test('confirmed fingerprint is appended once and removed without touching media fingerprints', () => {
  const mediaEntry = { ...mediaFingerprint, mediaId: 11, filename: 'card.jpg' }
  const first = addConfirmedCardFingerprint([mediaEntry], confirmedCandidateFingerprint)
  assert.equal(first.added, true)
  assert.equal(first.fingerprints.length, 2)
  assert.equal(isConfirmedCardFingerprint(first.fingerprints[1]), true)
  assert.equal(isCardImageFingerprint(first.fingerprints[1]), true)
  assert.equal((first.fingerprints[1] as { source: string }).source, 'confirmed')

  const duplicate = addConfirmedCardFingerprint(first.fingerprints, confirmedCandidateFingerprint)
  assert.equal(duplicate.added, false)
  assert.equal(duplicate.fingerprints.length, 2)

  const confirmed = parseConfirmedCardFingerprints(first.fingerprints)
  assert.equal(confirmed.length, 1)
  assert.deepEqual(confirmed[0], { ...confirmedCandidateFingerprint, source: 'confirmed' })

  const removed = removeConfirmedCardFingerprint(first.fingerprints, confirmedCandidateFingerprint)
  assert.equal(removed.removed, true)
  assert.equal(removed.fingerprints.length, 1)
  assert.equal((removed.fingerprints[0] as { mediaId: number }).mediaId, 11)
})

test('a card with a confirmed fingerprint is recalled by the next match', () => {
  const stored = addConfirmedCardFingerprint([], confirmedCandidateFingerprint)
  const library: CardLibraryEntry[] = [
    {
      id: 2579,
      name: 'ピカチュウ Grey Felt Hat',
      code: 'SV4a 217/190',
      price: 100000,
      imageUrl: null,
      ipName: 'ポケモン',
      seriesName: 'SV',
      rarityName: 'SAR',
      fingerprints: [
        mediaFingerprint,
        ...stored.fingerprints.filter(isCardImageFingerprint),
      ],
    },
  ]
  const result = matchCardAgainstLibrary(
    {
      fingerprint: confirmedCandidateFingerprint,
      attributes: { price: 100000 },
    },
    library,
  )
  assert.equal(result.decision, 'auto_match')
  assert.equal(result.top?.card.id, 2579)
  assert.equal(result.top?.visualScore, 1)
})
