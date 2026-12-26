import rawDictionary from './card-attribute-dictionary.json';

export const ATTRIBUTE_DICTIONARY_DIMENSIONS = [
  'ip',
  'series',
  'subSeries',
  'rarity',
  'cardStatus',
] as const;

export type AttributeDictionaryDimension = (typeof ATTRIBUTE_DICTIONARY_DIMENSIONS)[number];

/** 从卡牌库属性表导出的值字典：同一个值只应归属一个属性 key。 */
export interface AttributeDictionaryInput {
  version?: number;
  source?: string;
  dimensions: Partial<Record<AttributeDictionaryDimension, readonly unknown[]>>;
}

export interface AttributeDictionary {
  version: number;
  source: string;
  valuesByDimension: Readonly<Record<AttributeDictionaryDimension, readonly string[]>>;
  /** 规范化值 -> 可能归属的属性 key（按优先级排序），用于处理跨表重名。 */
  normalizedIndex: ReadonlyMap<string, readonly AttributeDictionaryDimension[]>;
  /** 卡牌状态下可识别的条件语义类（PSA / 未開封 / 裸卡 / pack）。 */
  cardStatusClasses: ReadonlyMap<string, string>;
  rarityHasPromo: boolean;
}

export interface ResolvedAttributeMarkerValue {
  dimension: AttributeDictionaryDimension;
  canonical: string;
  matchedValue: string | null;
}

const DIMENSION_PRIORITY: readonly AttributeDictionaryDimension[] = [
  'cardStatus',
  'rarity',
  'series',
  'ip',
  'subSeries',
];

export const LABEL_PRICE_ONLY_RE =
  /^(?:(?:US\$|USD|\$|¥|￥)\s*)?\d[\d,]*(?:\.\d+)?\s*(?:円)?$/i;

export function normalizeAttributeText(value: string): string {
  return value
    .normalize('NFKC')
    .toLowerCase()
    .replace(/[\s　]+/g, '')
    .replace(/[()（）【】\[\]・·.,，。:：;；'"“”‘’_\-/\\]/g, '');
}

export function classifyCardStatusCanonical(normalized: string): string | null {
  if (normalized === '') return null;
  if (
    normalized.includes('psa') ||
    normalized.includes('鑑定') ||
    normalized.includes('鑑定品') ||
    normalized.includes('bgs') ||
    normalized.includes('cgc') ||
    normalized.includes('ars')
  ) {
    return 'psa';
  }
  if (
    normalized.includes('未開封') ||
    normalized.includes('未开封') ||
    normalized.includes('未開') ||
    normalized.includes('シュリンク') ||
    normalized.includes('unopened') ||
    normalized.includes('shrink')
  ) {
    return 'unopened';
  }
  if (normalized.includes('パック') || normalized.includes('pack')) return 'pack';
  if (
    normalized.includes('裸卡') ||
    normalized.includes('シングル') ||
    normalized.includes('raw') ||
    normalized.includes('single')
  ) {
    return 'raw';
  }
  return null;
}

function isPromoLikeNormalized(normalized: string): boolean {
  return normalized.includes('promo') || normalized.includes('プロモ');
}

export function createAttributeDictionary(input: AttributeDictionaryInput): AttributeDictionary {
  const valuesByDimension = {} as Record<AttributeDictionaryDimension, string[]>;
  const normalizedIndex = new Map<string, AttributeDictionaryDimension[]>();
  const cardStatusClasses = new Map<string, string>();
  let rarityHasPromo = false;

  for (const dimension of ATTRIBUTE_DICTIONARY_DIMENSIONS) {
    const seen = new Set<string>();
    const values: string[] = [];
    const entries = input.dimensions[dimension] ?? [];
    for (const raw of entries) {
      if (typeof raw !== 'string') continue;
      const trimmed = raw.trim();
      if (trimmed === '') continue;
      const normalized = normalizeAttributeText(trimmed);
      if (normalized === '') continue;
      if (!seen.has(trimmed)) {
        seen.add(trimmed);
        values.push(trimmed);
      }
      const dimensions = normalizedIndex.get(normalized) ?? [];
      if (!dimensions.includes(dimension)) dimensions.push(dimension);
      normalizedIndex.set(normalized, dimensions);
      if (dimension === 'cardStatus') {
        const canonical = classifyCardStatusCanonical(normalized);
        if (canonical !== null && !cardStatusClasses.has(canonical)) {
          cardStatusClasses.set(canonical, trimmed);
        }
      }
      if (dimension === 'rarity' && isPromoLikeNormalized(normalized)) rarityHasPromo = true;
    }
    valuesByDimension[dimension] = values;
  }

  for (const dimensions of normalizedIndex.values()) {
    dimensions.sort(
      (left, right) => DIMENSION_PRIORITY.indexOf(left) - DIMENSION_PRIORITY.indexOf(right),
    );
  }

  return {
    version: typeof input.version === 'number' ? input.version : 1,
    source: typeof input.source === 'string' ? input.source : 'koduckya attribute tables',
    valuesByDimension,
    normalizedIndex,
    cardStatusClasses,
    rarityHasPromo,
  };
}

export const DEFAULT_ATTRIBUTE_DICTIONARY = createAttributeDictionary(
  rawDictionary as AttributeDictionaryInput,
);

/**
 * 按标识值在属性字典中反查它属于哪个属性 key。
 * 只接受字典里真实存在的值（或能归一到字典已有卡牌状态语义类的品相写法），
 * 无法归属或字典中不存在的文本一律视为非法标识并被忽略。
 */
export function resolveAttributeMarkerValue(
  text: string,
  dictionary: AttributeDictionary = DEFAULT_ATTRIBUTE_DICTIONARY,
): ResolvedAttributeMarkerValue | null {
  const trimmed = text.trim();
  if (trimmed === '' || LABEL_PRICE_ONLY_RE.test(trimmed)) return null;
  const normalized = normalizeAttributeText(trimmed);
  if (normalized === '') return null;

  // 先按值在字典中精确反查属性 key，避免把「ポケカPSA10」这类合法 IP 值误判为 PSA 品相。
  const dimensions = dictionary.normalizedIndex.get(normalized);
  if (dimensions && dimensions.length > 0) {
    const dimension = dimensions[0]!;
    if (dimension === 'cardStatus') {
      const canonical = classifyCardStatusCanonical(normalized) ?? normalized;
      return { dimension, canonical, matchedValue: null };
    }
    return { dimension, canonical: normalized, matchedValue: null };
  }

  // 字典中没有完全一致的值时，再把品相写法归到语义类（PSA10 -> psa / 裸卡 -> raw），
  // 但必须有对应卡牌状态值存在于字典中才算合法。
  const conditionClass = classifyCardStatusCanonical(normalized);
  if (conditionClass !== null && dictionary.cardStatusClasses.has(conditionClass)) {
    return {
      dimension: 'cardStatus',
      canonical: conditionClass,
      matchedValue: dictionary.cardStatusClasses.get(conditionClass) ?? null,
    };
  }

  // 稀有度里的「プロモ / Promo (P)」写法差异较大，统一按 promo 语义认作合法稀有度。
  if (isPromoLikeNormalized(normalized) && dictionary.rarityHasPromo) {
    return { dimension: 'rarity', canonical: normalized, matchedValue: null };
  }

  return null;
}

export function attributeDictionaryToJSON(dictionary: AttributeDictionary): {
  version: number;
  source: string;
  dimensions: Record<AttributeDictionaryDimension, readonly string[]>;
} {
  return {
    version: dictionary.version,
    source: dictionary.source,
    dimensions: dictionary.valuesByDimension,
  };
}
