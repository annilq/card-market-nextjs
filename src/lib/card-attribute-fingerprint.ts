import { createHash } from 'node:crypto';
import {
  ATTRIBUTE_DICTIONARY_DIMENSIONS,
  DEFAULT_ATTRIBUTE_DICTIONARY,
  LABEL_PRICE_ONLY_RE,
  normalizeAttributeText,
  resolveAttributeMarkerValue,
  type AttributeDictionary,
  type AttributeDictionaryDimension,
  type ResolvedAttributeMarkerValue,
} from './card-attribute-dictionary';

export { normalizeAttributeText };

export const CARD_ATTRIBUTE_FINGERPRINT_VERSION = 'afp-v1';
export const CARD_MARKER_FINGERPRINT_VERSION = 'mfp-v1';

export const CARD_ATTRIBUTE_DIMENSIONS = ATTRIBUTE_DICTIONARY_DIMENSIONS;
export type CardAttributeDimension = AttributeDictionaryDimension;

export const CARD_MARKER_SOURCES = [
  'condition',
  'series',
  'rarity',
  'ip',
  'subSeries',
] as const;
export type CardMarkerSource = (typeof CARD_MARKER_SOURCES)[number];

/** 卡牌库属性指纹：对「属性维度 + 规范化属性值」的确定性摘要。 */
export interface CardAttributeFingerprint {
  version: typeof CARD_ATTRIBUTE_FINGERPRINT_VERSION;
  dimension: CardAttributeDimension;
  value: string;
  key: string;
}

/**
 * 卡牌下方标识指纹：标识文本按属性值字典反查所属属性 key（ip / series / subSeries / rarity / cardStatus），
 * 再用确定性摘要作为指纹，用于后续与卡牌库属性指纹建立关联。
 */
export interface CardAttributeMarkerFingerprint {
  version: typeof CARD_MARKER_FINGERPRINT_VERSION;
  source: CardMarkerSource;
  dimension: CardAttributeDimension | null;
  canonical: string;
  text: string;
  key: string;
}

/** 人工确认后写入卡牌库的属性关联：标识指纹 -> 卡牌库属性指纹。 */
export interface CardConfirmedAttributeBinding {
  version: typeof CARD_MARKER_FINGERPRINT_VERSION;
  markerKey: string;
  markerText: string;
  source: CardMarkerSource;
  dimension: CardAttributeDimension;
  attribute: CardAttributeFingerprint;
}

export const CARD_ATTRIBUTE_DIMENSION_LABELS: Record<CardAttributeDimension, string> = {
  ip: 'IP / 大类',
  series: '系列',
  subSeries: '子系列',
  rarity: '罕贵度',
  cardStatus: '卡牌状态',
};

export function isCardAttributeDimension(value: unknown): value is CardAttributeDimension {
  return (
    typeof value === 'string' &&
    (CARD_ATTRIBUTE_DIMENSIONS as readonly string[]).includes(value)
  );
}

export function isCardMarkerSource(value: unknown): value is CardMarkerSource {
  return (
    typeof value === 'string' && (CARD_MARKER_SOURCES as readonly string[]).includes(value)
  );
}

function sourceForDimension(dimension: CardAttributeDimension): CardMarkerSource {
  switch (dimension) {
    case 'cardStatus':
      return 'condition';
    case 'series':
      return 'series';
    case 'rarity':
      return 'rarity';
    case 'ip':
      return 'ip';
    case 'subSeries':
      return 'subSeries';
  }
}

function digestKey(prefix: string, input: string): string {
  return createHash('sha256')
    .update(`${prefix}:${input}`)
    .digest('hex')
    .slice(0, 20);
}

function markerFromResolution(
  text: string,
  resolved: ResolvedAttributeMarkerValue,
): CardAttributeMarkerFingerprint {
  const source = sourceForDimension(resolved.dimension);
  return {
    version: CARD_MARKER_FINGERPRINT_VERSION,
    source,
    dimension: resolved.dimension,
    canonical: resolved.canonical,
    text,
    key: digestKey(
      CARD_MARKER_FINGERPRINT_VERSION,
      `${source}:${resolved.dimension}:${resolved.canonical}`,
    ),
  };
}

/**
 * 按标识值反查属性 key 并生成标识指纹。
 * source 参数仅为兼容旧调用保留；实际 key 由字典中的值决定，且不在字典中的值返回 null。
 */
export function createCardAttributeMarker(
  _source: CardMarkerSource,
  text: string,
  dictionary: AttributeDictionary = DEFAULT_ATTRIBUTE_DICTIONARY,
): CardAttributeMarkerFingerprint | null {
  const trimmed = text.trim();
  if (trimmed === '') return null;
  const resolved = resolveAttributeMarkerValue(trimmed, dictionary);
  if (!resolved) return null;
  return markerFromResolution(trimmed, resolved);
}

export function normalizeCardAttributeMarker(
  value: unknown,
  dictionary: AttributeDictionary = DEFAULT_ATTRIBUTE_DICTIONARY,
): CardAttributeMarkerFingerprint | null {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null;
  const record = value as Record<string, unknown>;
  if (record.version !== CARD_MARKER_FINGERPRINT_VERSION) return null;
  if (!isCardMarkerSource(record.source)) return null;
  if (typeof record.text !== 'string') return null;
  if (record.dimension !== null && !isCardAttributeDimension(record.dimension)) return null;
  const created = createCardAttributeMarker(record.source, record.text, dictionary);
  if (!created) return null;
  if (created.source !== record.source) return null;
  if (record.dimension !== created.dimension) return null;
  return created;
}

export function isCardAttributeMarkerFingerprint(
  value: unknown,
): value is CardAttributeMarkerFingerprint {
  return normalizeCardAttributeMarker(value) !== null;
}

export function createCardAttributeFingerprint(
  dimension: CardAttributeDimension,
  value: string,
): CardAttributeFingerprint | null {
  const trimmed = value.trim();
  if (trimmed === '') return null;
  const normalized = normalizeAttributeText(trimmed);
  if (normalized === '') return null;
  return {
    version: CARD_ATTRIBUTE_FINGERPRINT_VERSION,
    dimension,
    value: trimmed,
    key: digestKey(CARD_ATTRIBUTE_FINGERPRINT_VERSION, `${dimension}:${normalized}`),
  };
}

export function isCardAttributeFingerprint(value: unknown): value is CardAttributeFingerprint {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record.version !== CARD_ATTRIBUTE_FINGERPRINT_VERSION) return false;
  if (!isCardAttributeDimension(record.dimension)) return false;
  if (typeof record.value !== 'string' || typeof record.key !== 'string') return false;
  const expected = createCardAttributeFingerprint(record.dimension, record.value);
  return expected !== null && expected.key === record.key;
}

export function isCardConfirmedAttributeBinding(
  value: unknown,
): value is CardConfirmedAttributeBinding {
  if (!value || typeof value !== 'object' || Array.isArray(value)) return false;
  const record = value as Record<string, unknown>;
  if (record.version !== CARD_MARKER_FINGERPRINT_VERSION) return false;
  if (typeof record.markerKey !== 'string' || !/^[0-9a-f]{20}$/i.test(record.markerKey)) return false;
  if (typeof record.markerText !== 'string') return false;
  if (!isCardMarkerSource(record.source)) return false;
  if (!isCardAttributeDimension(record.dimension)) return false;
  if (!isCardAttributeFingerprint(record.attribute)) return false;
  return (
    record.attribute.dimension === record.dimension &&
    typeof record.dimension === 'string'
  );
}

/**
 * 把视觉模型从「卡牌下方标签带（价格区域）」识别到的文本按属性值字典转为标识指纹。
 * 未知 / 非法文本（例如价格、1ED 印刷标记、字典里不存在的属性值）会被忽略。
 */
export function attributeMarkersFromLabelTexts(
  labels: readonly string[] | null | undefined,
  dictionary: AttributeDictionary = DEFAULT_ATTRIBUTE_DICTIONARY,
): CardAttributeMarkerFingerprint[] {
  const markers: CardAttributeMarkerFingerprint[] = [];
  const seen = new Set<string>();
  const push = (marker: CardAttributeMarkerFingerprint | null): void => {
    if (!marker || seen.has(marker.key)) return;
    seen.add(marker.key);
    markers.push(marker);
  };
  for (const label of labels ?? []) {
    if (typeof label !== 'string') continue;
    for (const part of label.split(/[\n,，、;；|]+/)) {
      const trimmed = part.trim();
      if (trimmed === '' || LABEL_PRICE_ONLY_RE.test(trimmed)) continue;
      const resolved = resolveAttributeMarkerValue(trimmed, dictionary);
      if (!resolved) continue;
      push(markerFromResolution(trimmed, resolved));
    }
  }
  return markers;
}

/** 从草稿的 labelMarkers（仅下方标签带）生成标识指纹。 */
export function attributeMarkersFromFields(
  fields: {
    labelMarkers?: readonly string[] | null;
  },
  dictionary: AttributeDictionary = DEFAULT_ATTRIBUTE_DICTIONARY,
): CardAttributeMarkerFingerprint[] {
  return attributeMarkersFromLabelTexts(fields.labelMarkers, dictionary);
}

export type CardAttributeValueMap = Partial<Record<CardAttributeDimension, string | null>>;

/** 按标识声明的属性维度，把标识指纹绑定到目标卡牌当前拥有的卡牌库属性值。 */
export function buildConfirmedAttributeBindings(
  markers: readonly CardAttributeMarkerFingerprint[],
  values: CardAttributeValueMap,
): CardConfirmedAttributeBinding[] {
  const result: CardConfirmedAttributeBinding[] = [];
  const seen = new Set<string>();
  for (const marker of markers) {
    if (!marker.dimension) continue;
    const value = values[marker.dimension];
    if (typeof value !== 'string' || value.trim() === '') continue;
    const attribute = createCardAttributeFingerprint(marker.dimension, value);
    if (!attribute) continue;
    const dedupeKey = `${marker.key}|${marker.source}|${marker.dimension}|${attribute.key}`;
    if (seen.has(dedupeKey)) continue;
    seen.add(dedupeKey);
    result.push({
      version: marker.version,
      markerKey: marker.key,
      markerText: marker.text,
      source: marker.source,
      dimension: marker.dimension,
      attribute,
    });
  }
  return result;
}

export function attributeMarkersFromDraft(
  draft: {
    labelMarkers?: readonly string[] | null;
  },
  dictionary: AttributeDictionary = DEFAULT_ATTRIBUTE_DICTIONARY,
): CardAttributeMarkerFingerprint[] {
  return attributeMarkersFromFields(draft, dictionary);
}
