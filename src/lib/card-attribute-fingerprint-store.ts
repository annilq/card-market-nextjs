import {
  createCardAttributeFingerprint,
  isCardAttributeDimension,
  isCardMarkerSource,
  type CardConfirmedAttributeBinding,
} from './card-attribute-fingerprint'

export interface CardAttributeStorePool {
  query: (text: string, values?: unknown[]) => Promise<{ rows: unknown[] }>
}

interface MarkerAttributeRow {
  marker_key: unknown
  marker_text: unknown
  source: unknown
  attribute_key: unknown
  attribute_value: unknown
}

function isMarkerKey(value: unknown): value is string {
  return typeof value === 'string' && /^[0-9a-f]{20}$/i.test(value)
}

/**
 * 从全局表 card_attribute_fingerprints 读取「标识指纹 -> 库属性 key/value」映射。
 * 映射不绑定具体卡牌，任何卡牌遇到同一标识指纹时都可以复用这些查询条件。
 */
function isUndefinedTableError(error: unknown): boolean {
  if (!error || typeof error !== 'object') return false
  const record = error as { code?: unknown; message?: unknown }
  return (
    record.code === '42P01' ||
    (typeof record.message === 'string' && /relation .*card_attribute_fingerprints.* does not exist/i.test(record.message))
  )
}

export async function loadConfirmedAttributeBindings(
  pool: CardAttributeStorePool,
): Promise<CardConfirmedAttributeBinding[]> {
  let result: { rows: MarkerAttributeRow[] }
  try {
    result = (await pool.query(
      `SELECT marker_key, marker_text, source, attribute_key, attribute_value
       FROM card_attribute_fingerprints
       ORDER BY id`,
    )) as { rows: MarkerAttributeRow[] }
  } catch (error) {
    // 迁移尚未应用时不让匹配接口整体 500；此时暂无人工确认的全局属性映射。
    if (isUndefinedTableError(error)) return []
    throw error
  }

  const bindings: CardConfirmedAttributeBinding[] = []
  for (const row of result.rows) {
    if (!isMarkerKey(row.marker_key) || typeof row.marker_text !== 'string') continue
    if (!isCardMarkerSource(row.source)) continue
    if (!isCardAttributeDimension(row.attribute_key)) continue
    if (typeof row.attribute_value !== 'string') continue
    const attribute = createCardAttributeFingerprint(row.attribute_key, row.attribute_value)
    if (!attribute) continue
    bindings.push({
      version: 'mfp-v1',
      markerKey: row.marker_key,
      markerText: row.marker_text,
      source: row.source,
      dimension: row.attribute_key,
      attribute,
    })
  }
  return bindings
}

/**
 * 写入/更新全局「标识指纹 -> 库属性 key/value」映射。
 * 同一标识可对应多个属性值；相同 (marker_key, attribute_key, attribute_value) 去重。
 */
export async function saveConfirmedAttributeBindings(
  pool: CardAttributeStorePool,
  bindings: readonly CardConfirmedAttributeBinding[],
): Promise<number> {
  let saved = 0
  for (const binding of bindings) {
    await pool.query(
      `INSERT INTO card_attribute_fingerprints (
         marker_key,
         marker_text,
         source,
         attribute_key,
         attribute_value,
         attribute_fingerprint_key,
         created_at,
         updated_at
       )
       VALUES ($1, $2, $3, $4, $5, $6, NOW(), NOW())
       ON CONFLICT (marker_key, attribute_key, attribute_value)
       DO UPDATE SET
         marker_text = EXCLUDED.marker_text,
         source = EXCLUDED.source,
         attribute_fingerprint_key = EXCLUDED.attribute_fingerprint_key,
         updated_at = NOW()`,
      [
        binding.markerKey,
        binding.markerText,
        binding.source,
        binding.dimension,
        binding.attribute.value,
        binding.attribute.key,
      ],
    )
    saved += 1
  }
  return saved
}
