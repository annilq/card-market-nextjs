import {
  CARD_FINGERPRINT_VERSION,
  isCardImageFingerprint,
  type CardImageFingerprint,
} from './card-image-fingerprint'

/** 审核人员确认匹配后写入卡牌的额外视觉指纹：来源标注为 confirmed，无 mediaId。 */
export interface ConfirmedCardFingerprint extends CardImageFingerprint {
  source: 'confirmed'
}

export function isConfirmedCardFingerprint(value: unknown): value is ConfirmedCardFingerprint {
  if (!isCardImageFingerprint(value)) return false
  return (value as { source?: unknown }).source === 'confirmed'
}

export function fingerprintsEqual(
  left: CardImageFingerprint,
  right: CardImageFingerprint,
): boolean {
  return (
    left.version === right.version &&
    left.artPHash === right.artPHash &&
    left.artDHash === right.artDHash &&
    left.fullPHash === right.fullPHash &&
    left.palette.length === right.palette.length &&
    left.palette.every((value, index) => value === right.palette[index])
  )
}

export function parseConfirmedCardFingerprints(value: unknown): ConfirmedCardFingerprint[] {
  if (!Array.isArray(value)) return []
  const result: ConfirmedCardFingerprint[] = []
  for (const entry of value) {
    if (!isConfirmedCardFingerprint(entry)) continue
    if (entry.version !== CARD_FINGERPRINT_VERSION) continue
    result.push({
      version: entry.version,
      artPHash: entry.artPHash,
      artDHash: entry.artDHash,
      fullPHash: entry.fullPHash,
      palette: [...entry.palette],
      source: 'confirmed',
    })
  }
  return result
}

/** 加入人工确认指纹；已有同指纹（无论来源）时不重复写入。 */
export function addConfirmedCardFingerprint(
  raw: unknown,
  fingerprint: CardImageFingerprint,
): { fingerprints: unknown[]; added: boolean } {
  const entries = Array.isArray(raw) ? [...raw] : []
  const exists = entries.some(
    (entry) => isCardImageFingerprint(entry) && fingerprintsEqual(entry, fingerprint),
  )
  if (exists) return { fingerprints: entries, added: false }
  entries.push({
    version: fingerprint.version,
    artPHash: fingerprint.artPHash,
    artDHash: fingerprint.artDHash,
    fullPHash: fingerprint.fullPHash,
    palette: [...fingerprint.palette],
    source: 'confirmed',
  } satisfies ConfirmedCardFingerprint)
  return { fingerprints: entries, added: true }
}

/** 只移除来源为 confirmed 的同指纹项，不触碰卡牌图片生成的媒体指纹。 */
export function removeConfirmedCardFingerprint(
  raw: unknown,
  fingerprint: CardImageFingerprint,
): { fingerprints: unknown[]; removed: boolean } {
  if (!Array.isArray(raw)) return { fingerprints: [], removed: false }
  let removed = false
  const entries = raw.filter((entry) => {
    if (isConfirmedCardFingerprint(entry) && fingerprintsEqual(entry, fingerprint)) {
      removed = true
      return false
    }
    return true
  })
  return { fingerprints: entries, removed }
}
