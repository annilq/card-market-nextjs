import type { CollectionConfig } from 'payload'

import { moduleRead, roleAction } from '@/access/roles'

export const MATCH_DECISIONS = ['auto_match', 'needs_review', 'no_match', 'error'] as const
export const CARD_LINK_SOURCES = ['none', 'auto', 'manual'] as const

export const MarketObservations: CollectionConfig = {
  slug: 'market-observations',
  labels: {
    singular: { zh: '行情观测', en: 'Market observation', ja: '相場観測' },
    plural: { zh: '行情观测', en: 'Market observations', ja: '相場観測' },
  },
  admin: {
    useAsTitle: 'idempotencyKey',
    defaultColumns: [
      'cardName',
      'collectorNo',
      'price',
      'priceType',
      'source',
      'card',
      'matchDecision',
      'syncedAt',
    ],
    group: { zh: '行情', en: 'Market', ja: '相場' },
    description: {
      zh: '采集项目同步的清洗后行情观测（不存原文与图片）。主项目负责卡牌匹配，自动匹配成功后写入所属卡牌；人工改绑后同步不会覆盖。',
      en: 'Cleaned observations synced by the collector (no raw text or images). The main app owns card matching; manual card links are preserved on resync.',
      ja: '収集プロジェクトから同期される整形済み観測（原文・画像は保存しません）。カード照合は本体が行い、手動紐付けは再同期でも保持します。',
    },
  },
  hooks: {
    beforeChange: [
      ({ data, originalDoc, req }) => {
        if ((req.context as Record<string, unknown> | undefined)?.marketSync === true) return data
        if (!data || !Object.prototype.hasOwnProperty.call(data, 'card')) return data
        const toId = (value: unknown): number | null => {
          if (typeof value === 'number') return value
          if (value && typeof value === 'object' && typeof (value as { id?: unknown }).id === 'number') {
            return (value as { id: number }).id
          }
          return null
        }
        const nextCard = toId(data.card)
        const previousCard = toId(originalDoc?.card)
        if (nextCard !== previousCard) {
          data.cardLinkSource = nextCard !== null ? 'manual' : 'none'
        }
        return data
      },
    ],
  },
  access: {
    read: moduleRead('market-observations', () => false),
    create: roleAction('market-observations', 'create'),
    update: roleAction('market-observations', 'update'),
    delete: roleAction('market-observations', 'delete'),
  },
  fields: [
    {
      name: 'idempotencyKey',
      label: { zh: '幂等键', en: 'Idempotency key', ja: '冪等キー' },
      type: 'text',
      required: true,
      unique: true,
      admin: { readOnly: true },
    },
    {
      name: 'source',
      label: { zh: '行情源', en: 'Source', ja: 'ソース' },
      type: 'relationship',
      relationTo: 'market-sources',
      required: true,
      index: true,
    },
    {
      name: 'sourceType',
      label: { zh: '来源类型', en: 'Source type', ja: 'ソース種別' },
      type: 'select',
      required: true,
      defaultValue: 'market',
      options: [
        { label: { zh: '市场（大店）', en: 'Market (large store)', ja: '市場（大手店）' }, value: 'market' },
        { label: { zh: '当地（名古屋）', en: 'Local (Nagoya)', ja: '地域（名古屋）' }, value: 'local' },
      ],
    },
    {
      name: 'sourceUrl',
      label: { zh: '原帖 / 原页面链接', en: 'Source URL', ja: '元投稿 / 元ページ URL' },
      type: 'text',
      required: true,
    },
    {
      name: 'publishedAt',
      label: { zh: '发布时间', en: 'Published at', ja: '公開日時' },
      type: 'date',
      index: true,
    },
    {
      type: 'row',
      fields: [
        {
          name: 'imageIndex',
          label: { zh: '图片序号', en: 'Image index', ja: '画像番号' },
          type: 'number',
          defaultValue: 0,
          admin: { width: '50%', readOnly: true },
        },
        {
          name: 'cardIndex',
          label: { zh: '卡牌序号', en: 'Card index', ja: 'カード番号' },
          type: 'number',
          defaultValue: 0,
          admin: { width: '50%', readOnly: true },
        },
      ],
    },
    {
      name: 'cardName',
      label: { zh: '卡名', en: 'Card name', ja: 'カード名' },
      type: 'text',
      index: true,
    },
    { name: 'cardNameNormalized', label: { zh: '卡名（规范化）', en: 'Normalized card name', ja: 'カード名（正規化）' }, type: 'text' },
    { name: 'collectorNo', label: { zh: '编号', en: 'Collector number', ja: 'カード番号' }, type: 'text', index: true },
    { name: 'setCode', label: { zh: '卡包代号', en: 'Set code', ja: 'セットコード' }, type: 'text' },
    { name: 'series', label: { zh: '系列', en: 'Series', ja: 'シリーズ' }, type: 'text' },
    { name: 'era', label: { zh: '时代', en: 'Era', ja: '時代' }, type: 'text' },
    { name: 'rarity', label: { zh: '稀有度', en: 'Rarity', ja: 'レアリティ' }, type: 'text' },
    { name: 'rarityNormalized', label: { zh: '稀有度（规范化）', en: 'Normalized rarity', ja: 'レアリティ（正規化）' }, type: 'text' },
    { name: 'language', label: { zh: '语种', en: 'Language', ja: '言語' }, type: 'text' },
    { name: 'year', label: { zh: '年份', en: 'Year', ja: '年' }, type: 'number' },
    { name: 'printEdition', label: { zh: '印刷刷次', en: 'Print edition', ja: '印刷版' }, type: 'text' },
    { name: 'foil', label: { zh: '闪膜', en: 'Foil', ja: '箔' }, type: 'text' },
    { name: 'illustrationVersion', label: { zh: '插画版本', en: 'Illustration version', ja: 'イラスト版' }, type: 'text' },
    { name: 'packName', label: { zh: '卡包全称', en: 'Pack name', ja: 'パック名' }, type: 'text' },
    { name: 'artist', label: { zh: '画师', en: 'Artist', ja: 'イラストレーター' }, type: 'text' },
    { name: 'condition', label: { zh: '品相', en: 'Condition', ja: '状態' }, type: 'text' },
    {
      type: 'row',
      fields: [
        {
          name: 'price',
          label: { zh: '价格', en: 'Price', ja: '価格' },
          type: 'number',
          index: true,
          admin: { width: '34%' },
        },
        {
          name: 'priceType',
          label: { zh: '价格类型', en: 'Price type', ja: '価格種別' },
          type: 'select',
          required: true,
          defaultValue: 'unknown',
          options: [
            { label: { zh: '买取', en: 'Buyback', ja: '買取' }, value: 'buyback' },
            { label: { zh: '卖价', en: 'Sale', ja: '販売' }, value: 'sale' },
            { label: { zh: '未标明', en: 'Unknown', ja: '不明' }, value: 'unknown' },
          ],
          admin: { width: '33%' },
        },
        {
          name: 'currency',
          label: { zh: '币种', en: 'Currency', ja: '通貨' },
          type: 'text',
          defaultValue: 'JPY',
          admin: { width: '33%' },
        },
      ],
    },
    {
      name: 'evidence',
      label: { zh: '证据片段', en: 'Evidence', ja: '根拠' },
      type: 'json',
      admin: { readOnly: true },
    },
    {
      name: 'confidence',
      label: { zh: '置信度', en: 'Confidence', ja: '信頼度' },
      type: 'json',
      admin: { readOnly: true },
    },
    {
      name: 'attributeStatus',
      label: { zh: '属性状态', en: 'Attribute status', ja: '属性状態' },
      type: 'json',
      admin: { readOnly: true },
    },
    {
      name: 'sourceFingerprint',
      label: { zh: '来源视觉指纹', en: 'Source fingerprint', ja: '元画像フィンガープリント' },
      type: 'json',
      admin: { readOnly: true },
    },
    {
      name: 'card',
      label: { zh: '所属卡牌', en: 'Card', ja: 'カード' },
      type: 'relationship',
      relationTo: 'cards',
      index: true,
    },
    {
      name: 'cardLinkSource',
      label: { zh: '归属方式', en: 'Card link source', ja: '紐付け方法' },
      type: 'select',
      required: true,
      defaultValue: 'none',
      options: [
        { label: { zh: '未归属', en: 'Unlinked', ja: '未紐付け' }, value: 'none' },
        { label: { zh: '自动匹配', en: 'Auto matched', ja: '自動照合' }, value: 'auto' },
        { label: { zh: '人工指定', en: 'Manual', ja: '手動' }, value: 'manual' },
      ],
      admin: { readOnly: true },
    },
    {
      name: 'matchDecision',
      label: { zh: '匹配结论', en: 'Match decision', ja: '照合結果' },
      type: 'select',
      required: true,
      defaultValue: 'no_match',
      options: [
        { label: { zh: '自动匹配', en: 'Auto match', ja: '自動一致' }, value: 'auto_match' },
        { label: { zh: '待复核', en: 'Needs review', ja: '要確認' }, value: 'needs_review' },
        { label: { zh: '无匹配', en: 'No match', ja: '一致なし' }, value: 'no_match' },
        { label: { zh: '匹配失败', en: 'Match error', ja: '照合失敗' }, value: 'error' },
      ],
    },
    { name: 'matchScore', label: { zh: '匹配分数', en: 'Match score', ja: '照合スコア' }, type: 'number' },
    { name: 'matchMargin', label: { zh: '分差', en: 'Margin', ja: '差' }, type: 'number' },
    {
      name: 'matchCandidates',
      label: { zh: '候选卡牌', en: 'Match candidates', ja: '候補カード' },
      type: 'json',
      admin: { readOnly: true },
    },
    {
      name: 'matchedAt',
      label: { zh: '匹配时间', en: 'Matched at', ja: '照合日時' },
      type: 'date',
    },
    {
      name: 'syncedAt',
      label: { zh: '同步时间', en: 'Synced at', ja: '同期日時' },
      type: 'date',
      index: true,
    },
  ],
}
