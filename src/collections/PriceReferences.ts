import type { CollectionConfig } from 'payload'

import { moduleRead, roleAction } from '@/access/roles'

export const PriceReferences: CollectionConfig = {
  slug: 'price-references',
  labels: {
    singular: { zh: '参考价', en: 'Price reference', ja: '参考価格' },
    plural: { zh: '参考价', en: 'Price references', ja: '参考価格' },
  },
  admin: {
    useAsTitle: 'date',
    defaultColumns: [
      'card',
      'date',
      'priceType',
      'marketPrice',
      'localPrice',
      'referencePrice',
      'ruleHit',
      'fluctuationLevel',
      'status',
    ],
    group: { zh: '行情', en: 'Market', ja: '相場' },
    description: {
      zh: '按「卡牌 + 日期 + 价格类型」生成的定价建议与审核记录。只作建议，系统永不自动写回卡牌价格；必须经人工审核确认后才写入 cards.price 与买取标记。',
      en: 'Per-card daily pricing suggestions and review records. Suggestions never write back to card prices automatically; a reviewer must confirm first.',
      ja: 'カード・日付・価格種別ごとの参考価格と承認記録。自動でカード価格へ書き戻すことはなく、担当者の承認後のみ反映します。',
    },
  },
  access: {
    read: moduleRead('price-references', () => false),
    create: roleAction('price-references', 'create'),
    update: roleAction('price-references', 'update'),
    delete: roleAction('price-references', 'delete'),
  },
  fields: [
    {
      name: 'card',
      label: { zh: '卡牌', en: 'Card', ja: 'カード' },
      type: 'relationship',
      relationTo: 'cards',
      required: true,
      index: true,
    },
    {
      name: 'date',
      label: { zh: '日期', en: 'Date', ja: '日付' },
      type: 'text',
      required: true,
      index: true,
      admin: {
        readOnly: true,
        description: {
          zh: '自然日（日本时间），格式 YYYY-MM-DD。每张卡同一天同一价格类型只保留一条快照。',
          en: 'Calendar day in Japan time (YYYY-MM-DD). One snapshot per card/day/price type.',
          ja: '日本時間の日付（YYYY-MM-DD）。カード・日付・価格種別ごとに1件のみ保持します。',
        },
      },
      validate: (value: unknown) => {
        if (typeof value !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value)) {
          return '日期格式必须为 YYYY-MM-DD'
        }
        return true
      },
    },
    {
      name: 'priceType',
      label: { zh: '价格类型', en: 'Price type', ja: '価格種別' },
      type: 'select',
      required: true,
      defaultValue: 'buyback',
      index: true,
      options: [
        { label: { zh: '买取', en: 'Buyback', ja: '買取' }, value: 'buyback' },
        { label: { zh: '卖价', en: 'Sale', ja: '販売' }, value: 'sale' },
        { label: { zh: '未标明', en: 'Unknown', ja: '不明' }, value: 'unknown' },
      ],
    },
    {
      type: 'row',
      fields: [
        {
          name: 'marketPrice',
          label: { zh: '市场价（大店均价）', en: 'Market price', ja: '市場価格' },
          type: 'number',
          admin: { width: '25%', readOnly: true },
        },
        {
          name: 'localPrice',
          label: { zh: '当地价（名古屋最高）', en: 'Local price', ja: '地域価格' },
          type: 'number',
          admin: { width: '25%', readOnly: true },
        },
        {
          name: 'marketCount',
          label: { zh: '市场来源数', en: 'Market count', ja: '市場件数' },
          type: 'number',
          defaultValue: 0,
          admin: { width: '25%', readOnly: true },
        },
        {
          name: 'localCount',
          label: { zh: '当地来源数', en: 'Local count', ja: '地域件数' },
          type: 'number',
          defaultValue: 0,
          admin: { width: '25%', readOnly: true },
        },
      ],
    },
    {
      type: 'row',
      fields: [
        {
          name: 'referencePrice',
          label: { zh: '参考价', en: 'Reference price', ja: '参考価格' },
          type: 'number',
          admin: { width: '33%', readOnly: true },
        },
        {
          name: 'suggestedBuyMark',
          label: { zh: '建议买取标记', en: 'Suggested buy mark', ja: '推奨買取マーク' },
          type: 'select',
          admin: { width: '33%', readOnly: true },
          options: [
            { label: { zh: '高价买取', en: 'High-value buyback', ja: '高額買取' }, value: 'high_value' },
            { label: { zh: '不减额买取', en: 'No-deduction buyback', ja: '減額なし買取' }, value: 'no_deduction' },
          ],
        },
        {
          name: 'ruleHit',
          label: { zh: '命中规则', en: 'Rule hit', ja: '適用ルール' },
          type: 'select',
          admin: { width: '34%', readOnly: true },
          options: [
            { label: { zh: 'R1 基准兜底', en: 'R1 fallback', ja: 'R1 フォールバック' }, value: 'R1' },
            { label: { zh: 'R2 不减额', en: 'R2 no-deduction', ja: 'R2 減額なし' }, value: 'R2' },
            { label: { zh: 'R3+R4 跟当地', en: 'R3+R4 follow local', ja: 'R3+R4 地域準拠' }, value: 'R3_R4' },
            { label: { zh: 'R5 仅市场', en: 'R5 market only', ja: 'R5 市場のみ' }, value: 'R5' },
            { label: { zh: 'R6 仅当地', en: 'R6 local only', ja: 'R6 地域のみ' }, value: 'R6' },
          ],
        },
      ],
    },
    {
      type: 'row',
      fields: [
        {
          name: 'fluctuationRate',
          label: { zh: '波动幅度', en: 'Fluctuation rate', ja: '変動率' },
          type: 'number',
          admin: { width: '33%', readOnly: true },
        },
        {
          name: 'fluctuationLevel',
          label: { zh: '波动等级', en: 'Fluctuation level', ja: '変動レベル' },
          type: 'select',
          required: true,
          defaultValue: 'normal',
          admin: { width: '33%', readOnly: true },
          options: [
            { label: { zh: '正常波动', en: 'Normal', ja: '正常' }, value: 'normal' },
            { label: { zh: '大幅波动', en: 'Large', ja: '大幅変動' }, value: 'large' },
          ],
        },
        {
          name: 'previousReferencePrice',
          label: { zh: '上一参考价', en: 'Previous reference', ja: '前回参考価格' },
          type: 'number',
          admin: { width: '34%', readOnly: true },
        },
      ],
    },
    {
      name: 'requiresConfirmation',
      label: { zh: '兜底规则需确认', en: 'Requires confirmation', ja: '要確認（フォールバック）' },
      type: 'checkbox',
      defaultValue: false,
      admin: { readOnly: true },
    },
    {
      name: 'status',
      label: { zh: '审核状态', en: 'Status', ja: '承認状態' },
      type: 'select',
      required: true,
      defaultValue: 'pending',
      index: true,
      admin: { readOnly: true },
      options: [
        { label: { zh: '待审核', en: 'Pending', ja: '承認待ち' }, value: 'pending' },
        { label: { zh: '已通过', en: 'Approved', ja: '承認済み' }, value: 'approved' },
        { label: { zh: '已忽略', en: 'Ignored', ja: '無視' }, value: 'ignored' },
      ],
    },
    {
      type: 'row',
      fields: [
        {
          name: 'reviewedBy',
          label: { zh: '审核人', en: 'Reviewed by', ja: '承認者' },
          type: 'relationship',
          relationTo: 'users',
          admin: { width: '50%', readOnly: true },
        },
        {
          name: 'reviewedAt',
          label: { zh: '审核时间', en: 'Reviewed at', ja: '承認日時' },
          type: 'date',
          admin: { width: '50%', readOnly: true },
        },
      ],
    },
    {
      type: 'row',
      fields: [
        {
          name: 'appliedPrice',
          label: { zh: '写入价格', en: 'Applied price', ja: '反映価格' },
          type: 'number',
          admin: { width: '25%', readOnly: true },
        },
        {
          name: 'appliedIsHighValue',
          label: { zh: '写入高价买取', en: 'Applied high-value', ja: '反映 高額買取' },
          type: 'checkbox',
          defaultValue: false,
          admin: { width: '25%', readOnly: true },
        },
        {
          name: 'appliedIsNoDeduction',
          label: { zh: '写入不减额', en: 'Applied no-deduction', ja: '反映 減額なし' },
          type: 'checkbox',
          defaultValue: false,
          admin: { width: '25%', readOnly: true },
        },
      ],
    },
    {
      type: 'row',
      fields: [
        {
          name: 'previousPrice',
          label: { zh: '写入前价格', en: 'Previous price', ja: '反映前価格' },
          type: 'number',
          admin: { width: '25%', readOnly: true },
        },
        {
          name: 'previousIsHighValue',
          label: { zh: '写入前高价买取', en: 'Previous high-value', ja: '反映前 高額買取' },
          type: 'checkbox',
          defaultValue: false,
          admin: { width: '25%', readOnly: true },
        },
        {
          name: 'previousIsNoDeduction',
          label: { zh: '写入前不减额', en: 'Previous no-deduction', ja: '反映前 減額なし' },
          type: 'checkbox',
          defaultValue: false,
          admin: { width: '25%', readOnly: true },
        },
      ],
    },
  ],
}
